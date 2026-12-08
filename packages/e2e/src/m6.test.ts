import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  ServiceCallError,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { AskView, PairingOffer, ProjectId, ThreadId, WhoAmI } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** The part of a client store a test waits on. */
interface StoreApi<T> {
  getState(): T;
  subscribe(listener: (state: T) => void): () => void;
}

function waitFor<T>(store: StoreApi<T>, test: (s: T) => boolean, what: string, ms = 10_000) {
  return new Promise<T>((resolve, reject) => {
    if (test(store.getState())) {
      resolve(store.getState());
      return;
    }
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${what}`));
    }, ms);
    const off = store.subscribe((s) => {
      if (!test(s)) return;
      clearTimeout(timer);
      off();
      resolve(s);
    });
  });
}

let root: string;
let server: RunningServer;
let desktop: CodeForgeClient;
const extra: CodeForgeClient[] = [];

const clientWith = (getToken: () => string | null) => {
  const c = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, getToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  extra.push(c);
  return c;
};

async function pair(
  offerParams: Record<string, unknown> = {},
): Promise<{ offer: PairingOffer; token: string }> {
  const offer = (await desktop.call("device.createPairing", offerParams)) as PairingOffer;
  const response = await fetch(`${server.url}/api/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: offer.code, label: "Phone" }),
  });
  const body = (await response.json()) as { token: string };
  return { offer, token: body.token };
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-m6-"));
  await mkdir(path.join(root, "data"));
  await mkdir(path.join(root, "project"));
  server = await startServer({
    dataDir: path.join(root, "data"),
    buildKind: "dev",
    host: "127.0.0.1",
    port: 0,
    webDir: null,
    extraOrigins: [],
    clock: systemClock,
    scheduler: systemScheduler,
    logger: noopLogger,
    replay: {
      startDelayMs: 5,
      chunkDelayMs: 1,
      capabilities: { runtimeModes: ["supervised", "auto-edit", "full-access"] },
    },
    clis: { claude: null, codex: null },
    batchWindowMs: 10,
  });
  desktop = clientWith(() => server.localToken);
  await waitFor(desktop.connection, (s) => s.status === "live", "desktop live");
});

afterEach(async () => {
  projectId = null;
  for (const c of extra.splice(0)) c.close();
  await server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

let projectId: ProjectId | null = null;

async function threadWithAsk(c: CodeForgeClient, runtimeMode?: "full-access") {
  if (!projectId) {
    const project = await c.command("project.create", { rootPath: path.join(root, "project") });
    projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
  }
  const created = await c.command("thread.create", { projectId, instanceId: REPLAY_INSTANCE_ID });
  const threadId = (created.status === "accepted" ? created.createdIds[0] : "") as ThreadId;
  if (runtimeMode) await c.command("thread.setRuntimeMode", { threadId, runtimeMode });
  return threadId;
}

describe("unauthenticated", () => {
  it("refuses sockets without a ticket, and a browser without a token learns it must pair", async () => {
    const ws = await import("ws");
    const socket = new ws.WebSocket(`${server.url.replace("http", "ws")}/ws`);
    const status = await new Promise<number>((resolve) => {
      socket.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      socket.once("open", () => resolve(101));
    });
    expect(status).toBe(401);
    const stranger = clientWith(() => null);
    await waitFor(stranger.connection, (s) => s.status === "unauthenticated", "unauthenticated");
    const bad = clientWith(() => "cfd_not-a-real-token");
    await waitFor(bad.connection, (s) => s.status === "unauthenticated", "bad token refused");
  });

  it("refuses pairing from another site's page", async () => {
    const response = await fetch(`${server.url}/api/pair`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ code: "ABCDE-FGHJK", label: "x" }),
    });
    expect(response.status).toBe(403);
  });
});

describe("S50 — pair a device", () => {
  it("pairs with default scopes; can answer an ask; cannot open a terminal; the code is single-use", async () => {
    const { offer, token } = await pair();
    expect(offer).toMatchObject({
      scopes: ["read", "run"],
      modeCeiling: "supervised",
      loopbackOnly: true,
    });
    expect(offer.urls[0]).toMatch(/\/pair#code=/);
    const phone = clientWith(() => token);
    await waitFor(phone.connection, (s) => s.status === "live", "phone live");
    await waitFor(phone.shell, (s) => s.loaded, "phone shell");
    const me = (await phone.call("auth.whoami", {})) as WhoAmI;
    expect(me).toMatchObject({ kind: "paired", label: "Phone", scopes: ["read", "run"] });

    const threadId = await threadWithAsk(desktop);
    const h = phone.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "thread on phone");
    expect((await phone.sendMessage(threadId, "/ask")).status).toBe("accepted");
    const withAsk = await waitFor(
      h.store,
      (s) => Object.values(s.asks).some((a) => a.status === "open"),
      "ask",
    );
    const ask = Object.values(withAsk.asks).find((a) => a.status === "open") as AskView;
    expect(
      (await phone.command("ask.respond", { askId: ask.id, answer: { optionId: "allow" } })).status,
    ).toBe("accepted");

    await expect(phone.call("terminal.open", { threadId })).rejects.toMatchObject({
      code: "permission_denied",
    });
    await expect(phone.call("device.list", {})).rejects.toBeInstanceOf(ServiceCallError);
    // Reading the to-do list needs `read`; adding to it writes a file (decision 240).
    expect(await phone.call("todo.read", { threadId })).toHaveProperty("sections");
    await expect(phone.call("todo.add", { threadId, text: "x" })).rejects.toMatchObject({
      code: "permission_denied",
    });
    expect((await phone.command("project.create", { rootPath: root })).status).toBe("rejected");

    const again = await fetch(`${server.url}/api/pair`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: offer.code, label: "Second phone" }),
    });
    expect(again.status).toBe(400);
    h.release();
  });

  it("cannot grant more than the granting device holds, and locks out repeated bad codes", async () => {
    const { token } = await pair({ scopes: ["read", "run", "admin"] });
    const admin = clientWith(() => token);
    await waitFor(admin.connection, (s) => s.status === "live", "admin phone");
    await expect(
      admin.call("device.createPairing", { scopes: ["terminal"] }),
    ).rejects.toMatchObject({ code: "scope_not_held" });

    const attempt = () =>
      fetch(`${server.url}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "ZZZZZ-ZZZZZ", label: "guess" }),
      });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i += 1) statuses.push((await attempt()).status);
    expect(statuses.slice(0, 5)).toEqual([400, 400, 400, 400, 400]);
    expect(statuses[5]).toBe(429);
  });
});

describe("S50b — mode ceiling", () => {
  it("a supervised-ceiling device sees full-access threads but cannot act on them or raise modes", async () => {
    const { token } = await pair();
    const phone = clientWith(() => token);
    await waitFor(phone.connection, (s) => s.status === "live", "phone live");
    const fullThread = await threadWithAsk(desktop, "full-access");
    const h = phone.openThread(fullThread);
    await waitFor(h.store, (s) => s.status === "ready", "readable");
    expect(await phone.sendMessage(fullThread, "hello")).toMatchObject({
      status: "rejected",
      error: { code: "ceiling_exceeded" },
    });
    const supervised = await threadWithAsk(desktop);
    expect(
      await phone.command("thread.setRuntimeMode", {
        threadId: supervised,
        runtimeMode: "auto-edit",
      }),
    ).toMatchObject({ status: "rejected", error: { code: "ceiling_exceeded" } });
    expect((await phone.sendMessage(supervised, "hello")).status).toBe("accepted");
    h.release();
  });
});

describe("S51 — revoke", () => {
  it("closes the device's socket within a second and refuses its token afterwards", async () => {
    const { token } = await pair();
    const phone = clientWith(() => token);
    await waitFor(phone.connection, (s) => s.status === "live", "phone live");
    const me = (await phone.call("auth.whoami", {})) as WhoAmI;
    const started = Date.now();
    await desktop.call("device.revoke", { deviceId: me.deviceId });
    await waitFor(phone.connection, (s) => s.status === "revoked", "phone cut off", 1000);
    expect(Date.now() - started).toBeLessThan(1000);
    const ticket = await fetch(`${server.url}/api/ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(ticket.status).toBe(401);
    // A device cannot revoke itself.
    const self = (await desktop.call("auth.whoami", {})) as WhoAmI;
    await expect(desktop.call("device.revoke", { deviceId: self.deviceId })).rejects.toMatchObject({
      code: "cannot_modify_self",
    });
  });
});
