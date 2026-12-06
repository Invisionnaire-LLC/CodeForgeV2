import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  itemText,
  type ThreadState,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ProjectId, ThreadId, ThreadStatus } from "@codeforge/contracts";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";

/** Resolves when the store reaches the state; event-driven, with a guard against hanging. */
function waitFor<S>(
  store: { getState(): S; subscribe(listener: (s: S) => void): () => void },
  predicate: (s: S) => boolean,
  label = "condition",
): Promise<S> {
  return new Promise((resolve, reject) => {
    if (predicate(store.getState())) {
      resolve(store.getState());
      return;
    }
    const guard = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${label}`));
    }, 10_000);
    const off = store.subscribe((s) => {
      if (!predicate(s)) return;
      clearTimeout(guard);
      off();
      resolve(s);
    });
  });
}

const lastRun = (s: ThreadState) => Object.values(s.runs).sort((a, b) => b.ordinal - a.ordinal)[0];

/** A connection ticket for the server's own (local) device. */
async function ticketFor(s: RunningServer): Promise<string> {
  const response = await fetch(`${s.url}/api/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${s.localToken}` },
  });
  return ((await response.json()) as { ticket: string }).ticket;
}

let root: string;
let server: RunningServer;
let client: CodeForgeClient;
let wsUrl: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-e2e-"));
  await mkdir(path.join(root, "data"));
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
    // Never drive a real provider from tests.
    clis: { claude: null, codex: null },
    batchWindowMs: 10,
  });
  wsUrl = `${server.url.replace("http", "ws")}/ws`;
  client = createClient({
    transport: webSocketTransport(wsUrl),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  await waitFor(client.connection, (s) => s.status === "live", "connection");
  await waitFor(client.shell, (s) => s.loaded, "shell snapshot");
});

afterEach(async () => {
  client.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
});

async function addProject(name: string): Promise<{ id: ProjectId; dir: string }> {
  const dir = path.join(root, name);
  await mkdir(dir);
  const result = await client.command("project.create", { rootPath: dir });
  if (result.status !== "accepted") throw new Error(result.error.code);
  return { id: result.createdIds[0] as ProjectId, dir };
}

async function addThread(projectId: ProjectId): Promise<ThreadId> {
  const result = await client.command("thread.create", { projectId });
  if (result.status !== "accepted") throw new Error(result.error.code);
  return result.createdIds[0] as ThreadId;
}

describe("S02 — add a project", () => {
  it("adds a non-Git folder under its folder name and rejects it twice", async () => {
    const { id } = await addProject("my-app");
    const shell = await waitFor(client.shell, (s) => id in s.projects, "project in shell");
    expect(shell.projects[id]?.name).toBe("my-app");

    const again = await client.command("project.create", { rootPath: path.join(root, "my-app") });
    expect(again).toMatchObject({ status: "rejected", error: { code: "project_exists" } });
    const missing = await client.command("project.create", { rootPath: path.join(root, "nope") });
    expect(missing).toMatchObject({ status: "rejected", error: { code: "path_not_found" } });
  });

  it("removing a project archives its threads and leaves every file on disk", async () => {
    const { id, dir } = await addProject("keep-me");
    await writeFile(path.join(dir, "important.txt"), "data");
    const threadId = await addThread(id);
    await waitFor(client.shell, (s) => threadId in s.threads, "thread in shell");

    await client.command("project.remove", { projectId: id });
    const shell = await waitFor(client.shell, (s) => !(id in s.projects), "project removed");
    expect(shell.threads[threadId]).toBeUndefined();
    expect(await readdir(dir)).toEqual(["important.txt"]);
  });
});

describe("S10 — send and stream", () => {
  it("shows the message at once, streams the reply and settles the status", async () => {
    const { id } = await addProject("chat");
    const threadId = await addThread(id);
    const statuses: ThreadStatus[] = [];
    client.shell.subscribe((s) => {
      const status = s.threads[threadId]?.status;
      if (status && statuses.at(-1) !== status) statuses.push(status);
    });
    const handle = client.openThread(threadId);
    await waitFor(handle.store, (s) => s.status === "ready", "thread snapshot");

    const sent = client.sendMessage(threadId, "hello");
    // The user message shows before the server confirms it.
    expect(handle.store.getState().pendingSends.map((p) => p.text)).toEqual(["hello"]);
    expect((await sent).status).toBe("accepted");

    const done = await waitFor(handle.store, (s) => lastRun(s)?.status === "completed", "run");
    expect(done.pendingSends).toEqual([]);
    const [item] = Object.values(done.items);
    expect(item && itemText(done, item.id)).toContain("> hello");
    await waitFor(client.shell, (s) => s.threads[threadId]?.status === "idle", "idle");
    expect(statuses).toEqual(["running", "idle"]);
    handle.release();
  });

  it("streams two threads concurrently", async () => {
    const { id } = await addProject("pair");
    const a = await addThread(id);
    const b = await addThread(id);
    const ha = client.openThread(a);
    const hb = client.openThread(b);
    await waitFor(ha.store, (s) => s.status === "ready");
    await waitFor(hb.store, (s) => s.status === "ready");

    await Promise.all([client.sendMessage(a, "alpha"), client.sendMessage(b, "beta")]);
    const [sa, sb] = await Promise.all([
      waitFor(ha.store, (s) => lastRun(s)?.status === "completed", "run a"),
      waitFor(hb.store, (s) => lastRun(s)?.status === "completed", "run b"),
    ]);
    const text = (s: ThreadState) => itemText(s, Object.values(s.items)[0]?.id ?? ("" as never));
    expect(text(sa)).toContain("> alpha");
    expect(text(sb)).toContain("> beta");
    expect(text(sa)).not.toContain("beta");
    ha.release();
    hb.release();
  });
});

describe("wire rules", () => {
  async function rawSocket(origin?: string) {
    const ticket = await ticketFor(server);
    const socket = new WebSocket(`${wsUrl}?ticket=${ticket}`, origin ? { origin } : {});
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    const replies: Record<string, unknown>[] = [];
    socket.on("message", (data) => replies.push(JSON.parse(String(data))));
    socket.send(
      JSON.stringify({
        type: "hello",
        handshake: {
          protocolVersion: 1,
          minPeerProtocolVersion: 1,
          appVersion: "raw",
          capabilityFlags: [],
        },
      }),
    );
    const results = async (count: number) =>
      waitFor(
        {
          getState: () => replies.filter((r) => r.type === "commandResult"),
          subscribe: (listener) => {
            const on = () => listener(replies.filter((r) => r.type === "commandResult"));
            socket.on("message", on);
            return () => socket.off("message", on);
          },
        },
        (r) => r.length >= count,
        "command results",
      );
    return { socket, results };
  }

  it("a duplicate command id over the wire has no second effect", async () => {
    const { id } = await addProject("dup");
    const { socket, results } = await rawSocket();
    const command = {
      type: "command",
      command: {
        commandId: "cmd_0190b3a5-7c1e-7abc-8def-0123456789ab",
        type: "thread.create",
        payload: { projectId: id },
        issuedAt: 0,
      },
    };
    socket.send(JSON.stringify(command));
    socket.send(JSON.stringify(command));
    const [first, second] = await results(2);
    expect(second).toEqual(first);
    const shell = await waitFor(client.shell, (s) => Object.keys(s.threads).length > 0);
    expect(Object.values(shell.threads).filter((t) => t.projectId === id)).toHaveLength(1);
    socket.close();
  });

  it("rejects server-only commands from a client", async () => {
    const { socket, results } = await rawSocket();
    socket.send(
      JSON.stringify({
        type: "command",
        command: {
          commandId: "cmd_0190b3a5-7c1e-7abc-8def-0123456789ac",
          type: "run.lost",
          payload: {},
          issuedAt: 0,
        },
      }),
    );
    const [result] = await results(1);
    expect(result).toMatchObject({
      result: { status: "rejected", error: { code: "validation_failed" } },
    });
    socket.close();
  });

  it("refuses WebSocket connections from other sites", async () => {
    await expect(rawSocket("https://evil.example")).rejects.toThrow(/403/);
  });
});
