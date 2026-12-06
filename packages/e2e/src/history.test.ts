import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpHistorySource,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { HistoryPage, ProjectId, ThreadId } from "@codeforge/contracts";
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
  root = await mkdtemp(path.join(tmpdir(), "codeforge-hist-"));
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

describe("history pages over HTTP (08)", () => {
  it("serves a signed-in device one bounded page of older runs", async () => {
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
    for (const text of ["one", "two", "three"]) await client.sendMessage(threadId, text);
    await waitFor(
      h.store,
      (s) => Object.values(s.runs).filter((r) => r.status === "completed").length === 3,
      "three runs",
    );
    h.release();
    const fetchHistory = httpHistorySource(server.url, async () => server.localToken);
    const page = (await fetchHistory(threadId, 3, 1)) as HistoryPage;
    expect(page.runs.map((r) => r.ordinal)).toEqual([2]);
    expect(page.hasMore).toBe(true);
    expect(page.messages.map((m) => m.text)).toEqual(["two"]);
    const anonymous = await fetch(`${server.url}/api/threads/${threadId}/history?beforeOrdinal=3`);
    expect(anonymous.status).toBe(401);
    await expect(
      httpHistorySource(server.url, async () => server.localToken)(
        "thr_00000000-0000-7000-8000-000000000000",
        3,
        5,
      ),
    ).rejects.toThrow("404");
  });
});
