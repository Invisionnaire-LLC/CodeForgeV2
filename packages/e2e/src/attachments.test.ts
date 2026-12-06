import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  uploadAttachment,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { AttachmentRef, AttachmentUrls, ProjectId, ThreadId } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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
let client: CodeForgeClient;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-att-"));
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
    replay: { startDelayMs: 5, chunkDelayMs: 1 },
    clis: { claude: null, codex: null },
    batchWindowMs: 10,
  });
  client = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  await waitFor(client.connection, (s) => s.status === "live", "live");
});

afterEach(async () => {
  client.close();
  await server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const png = () =>
  new Blob([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex")], { type: "image/png" });

describe("S18 — attachments", () => {
  it("uploads to the data directory, sends with a message, and the agent gets them", async () => {
    const image = await uploadAttachment(server.url, server.localToken, png(), "shot.png");
    const notes = await uploadAttachment(
      server.url,
      server.localToken,
      new Blob(["hello notes"], { type: "text/plain" }),
      "notes.md",
    );
    if (!image.ok || !notes.ok) throw new Error("upload failed");
    expect(image.ref).toMatchObject({ kind: "image", name: "shot.png", mime: "image/png" });
    // Stored in the data directory, never in the project.
    const stored = await readdir(path.join(root, "data", "attachments"), { recursive: true });
    expect(stored.some((f) => String(f).endsWith(".png"))).toBe(true);
    expect(await readdir(path.join(root, "project"))).toEqual([]);

    const project = await client.command("project.create", {
      rootPath: path.join(root, "project"),
    });
    const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
    const created = await client.command("thread.create", {
      projectId,
      instanceId: REPLAY_INSTANCE_ID,
    });
    const threadId = (created.status === "accepted" ? created.createdIds[0] : "") as ThreadId;
    const h = client.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "thread");
    const sent = await client.sendMessage(threadId, "look at these", [image.ref.id, notes.ref.id]);
    expect(sent.status).toBe("accepted");
    const done = await waitFor(
      h.store,
      (s) => Object.values(s.runs).some((r) => r.status === "completed"),
      "completed",
    );
    const message = Object.values(done.messages).find((m) => m.role === "user");
    expect(message?.attachments.map((a: AttachmentRef) => a.name)).toEqual([
      "shot.png",
      "notes.md",
    ]);
    const reply = Object.values(done.items).find((i) => i.kind === "assistant-text");
    expect(String(reply?.payload.text)).toContain(
      "You attached `shot.png` (image), `notes.md` (file)",
    );

    // An attachment belongs to one message.
    expect(await client.sendMessage(threadId, "again", [image.ref.id])).toMatchObject({
      status: "rejected",
      error: { code: "not_found" },
    });

    // Signed, short-lived URLs for <img>; a tampered signature gets nothing.
    const { urls } = (await client.call("attachment.urls", {
      ids: [image.ref.id],
    })) as AttachmentUrls;
    const url = urls[image.ref.id] ?? "";
    const ok = await fetch(`${server.url}${url}`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/png");
    const bad = await fetch(`${server.url}${url.replace(/sig=[^&]+/, "sig=forged")}`);
    expect(bad.status).toBe(404);
    h.release();
  });

  it("enforces type and size while streaming, and needs a signed-in device with run access", async () => {
    const exe = await uploadAttachment(
      server.url,
      server.localToken,
      new Blob(["MZ"], { type: "application/octet-stream" }),
      "tool.exe",
    );
    expect(exe).toMatchObject({ ok: false, code: "attachment_type_unsupported" });
    const huge = await uploadAttachment(
      server.url,
      server.localToken,
      new Blob([new Uint8Array(6 * 1024 * 1024)], { type: "image/png" }),
      "huge.png",
    );
    expect(huge).toMatchObject({ ok: false, code: "payload_too_large" });
    const anonymous = await uploadAttachment(server.url, null, png(), "x.png");
    expect(anonymous).toMatchObject({ ok: false, code: "unauthenticated" });
    // No declared size: the limit is enforced as the bytes arrive, and nothing is left behind.
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 8) controller.close();
        else {
          sent += 1;
          controller.enqueue(chunk);
        }
      },
    });
    const streamed = await fetch(`${server.url}/api/attachments?name=big.png`, {
      method: "POST",
      headers: { authorization: `Bearer ${server.localToken}`, "content-type": "image/png" },
      body,
      duplex: "half",
    } as RequestInit).catch(() => null);
    expect(streamed === null || streamed.status === 413).toBe(true);
    const incoming = path.join(root, "data", "attachments", "incoming");
    // The client sees the reset before the server has removed the partial file: give it a moment.
    const leftovers = async () => (existsSync(incoming) ? await readdir(incoming) : []);
    for (let i = 0; i < 50 && (await leftovers()).length > 0; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(await leftovers()).toEqual([]);
  });
});
