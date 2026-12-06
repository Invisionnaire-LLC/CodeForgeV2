import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ProjectId, ThreadId } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
const checkpointRefs = (cwd: string) =>
  sh(cwd, "for-each-ref", "--format=%(refname)", "refs/codeforge/").trim();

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
  root = await mkdtemp(path.join(tmpdir(), "codeforge-gc-"));
  await mkdir(path.join(root, "data"));
  await mkdir(path.join(root, "project"));
  const project = path.join(root, "project");
  sh(project, "init", "-q", "-b", "main");
  sh(project, "config", "user.email", "test@example.invalid");
  sh(project, "config", "user.name", "Test");
  await writeFile(path.join(project, "readme.md"), "hello\n");
  sh(project, "add", "-A");
  sh(project, "commit", "-q", "-m", "init");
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

describe("checkpoint clean-up (07, garbage collection)", () => {
  it("removes a removed project's checkpoint refs and leaves the repository otherwise alone", async () => {
    const project = path.join(root, "project");
    const created = await client.command("project.create", { rootPath: project });
    const projectId = (created.status === "accepted" ? created.createdIds[0] : "") as ProjectId;
    const thread = await client.command("thread.create", {
      projectId,
      instanceId: REPLAY_INSTANCE_ID,
    });
    const threadId = (thread.status === "accepted" ? thread.createdIds[0] : "") as ThreadId;
    const h = client.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "thread");
    await client.sendMessage(threadId, "hello");
    await waitFor(
      h.store,
      (s) => Object.values(s.runs).some((r) => r.checkpointState === "captured"),
      "checkpoint",
    );
    h.release();
    expect(checkpointRefs(project)).toContain(`refs/codeforge/checkpoints/${threadId}/`);

    await client.command("project.remove", { projectId });
    const deadline = Date.now() + 10_000;
    while (checkpointRefs(project) !== "" && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(checkpointRefs(project)).toBe("");
    expect(sh(project, "log", "--oneline").trim().split("\n")).toHaveLength(1);
  });
});
