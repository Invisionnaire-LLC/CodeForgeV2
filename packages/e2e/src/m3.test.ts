import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  type ThreadState,
  type TransportFactory,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ProjectId, ServerMessage, ThreadId } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";

/**
 * The crash-recovery suite (M3): the real server binary, real agent processes, killed hard.
 * Waiting on another process's OS state needs bounded polling; nothing else here sleeps.
 */

const MAIN = path.resolve(import.meta.dirname, "../../server/src/main.ts");

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function waitFor<S>(
  store: { getState(): S; subscribe(listener: (s: S) => void): () => void },
  predicate: (s: S) => boolean,
  label: string,
  timeoutMs = 30_000,
): Promise<S> {
  return new Promise((resolve, reject) => {
    if (predicate(store.getState())) {
      resolve(store.getState());
      return;
    }
    const guard = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for ${label}`));
    }, timeoutMs);
    const off = store.subscribe((s) => {
      if (!predicate(s)) return;
      clearTimeout(guard);
      off();
      resolve(s);
    });
  });
}

/** Polls an external condition (another process's state) with a bound. */
async function eventually(check: () => boolean, label: string, timeoutMs = 20_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`timed out: ${label}`);
}

/** Live processes whose command line carries the tag (agents and their children). */
function countTagged(tag: string): number {
  if (process.platform === "win32") {
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-Command",
        `@(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*${tag}*' }).Count`,
      ],
      { windowsHide: true },
    );
    return Number(out.toString().trim());
  }
  const out = execFileSync("ps", ["-eo", "args"]).toString();
  return out.split("\n").filter((line) => line.includes(tag) && !line.includes("ps -eo")).length;
}

function killTree(pid: number) {
  if (process.platform === "win32") {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    process.kill(-pid, "SIGKILL");
  }
}

interface ServerProcess {
  url: string;
  token: string;
  child: ChildProcess;
}

let root: string;
let dataDir: string;
let port: number;
let tag: string;
let server: ServerProcess | null = null;
let client: CodeForgeClient | null = null;

async function startServerProcess(): Promise<ServerProcess> {
  const child = spawn(
    process.execPath,
    [
      MAIN,
      "serve",
      "--data-dir",
      dataDir,
      "--port",
      String(port),
      "--log-level",
      "warn",
      "--ready-json",
    ],
    {
      env: {
        ...process.env,
        CODEFORGE_REPLAY_PROCESS: "1",
        CODEFORGE_PROVIDERS: "replay",
        CODEFORGE_REPLAY_TAG: tag,
        CODEFORGE_HOME: undefined,
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  const ready = await new Promise<{ url: string; token: string }>((resolve, reject) => {
    let out = "";
    const guard = setTimeout(() => reject(new Error(`server did not start: ${out}`)), 30_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const match = out.match(/CODEFORGE_READY (\{.*\})/);
      if (match?.[1]) {
        clearTimeout(guard);
        resolve(JSON.parse(match[1]) as { url: string; token: string });
      }
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.once("exit", (code) => reject(new Error(`server exited (${code}): ${out}`)));
  });
  return { ...ready, child };
}

/** The server dies hard: no shutdown, no settling. Its own children notice their pipes close. */
async function crashServer(target: ServerProcess) {
  const exited = new Promise((resolve) => target.child.once("exit", resolve));
  target.child.kill("SIGKILL");
  await exited;
}

function recordedAgents(): number[] {
  const db = new DatabaseSync(path.join(dataDir, "codeforge.db"), { readOnly: true });
  try {
    return db
      .prepare("SELECT pid FROM processes WHERE kind = 'replay-agent'")
      .all()
      .map((r) => Number(r.pid));
  } finally {
    db.close();
  }
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-m3-"));
  dataDir = path.join(root, "data");
  await mkdir(dataDir);
  await mkdir(path.join(root, "project"));
  port = await freePort();
  tag = `cfagent-${randomUUID().slice(0, 8)}`;
  server = await startServerProcess();
});

afterEach(async () => {
  client?.close();
  client = null;
  if (server) {
    const exited = new Promise((resolve) => server?.child.once("exit", resolve));
    server.child.kill("SIGTERM");
    if (process.platform === "win32") server.child.kill();
    await exited;
    server = null;
  }
  // Whatever happened in the test, nothing it started may be left running.
  await eventually(() => countTagged(tag) === 0, "agent processes gone");
  await rm(root, { recursive: true, force: true });
});

function connect(transport?: TransportFactory): CodeForgeClient {
  const wsUrl = `${server?.url.replace("http", "ws")}/ws`;
  client = createClient({
    transport: transport ?? webSocketTransport(wsUrl),
    // A restarted server issues a new local token: always ask the current one. While no server
    // is on record the request fails, so the client retries: the old token would be refused by
    // the new server, and a refused token is not retried.
    getTicket: () => {
      const current = server;
      if (!current) return Promise.reject(new Error("the server is down"));
      return httpTicketSource(current.url, () => current.token)();
    },
    appVersion: "e2e",
    frameMs: 1,
  });
  return client;
}

async function setup(threadCount: number) {
  const c = connect();
  await waitFor(c.connection, (s) => s.status === "live", "live");
  const project = await c.command("project.create", { rootPath: path.join(root, "project") });
  const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
  const threads: ThreadId[] = [];
  for (let i = 0; i < threadCount; i += 1) {
    const created = await c.command("thread.create", { projectId, instanceId: REPLAY_INSTANCE_ID });
    threads.push((created.status === "accepted" ? created.createdIds[0] : "") as ThreadId);
  }
  return { c, threads };
}

const latest = (s: ThreadState) => Object.values(s.runs).sort((a, b) => b.ordinal - a.ordinal)[0];
const streamingIn = (s: ThreadState) =>
  latest(s)?.status === "running" && Object.values(s.liveText).some((t) => t.length > 0);

describe("S20 — kill the server mid-turn", () => {
  it("both threads reconnect and their runs continue to completion; nothing is left running", async () => {
    const { c, threads } = await setup(2);
    const handles = threads.map((id) => c.openThread(id));
    await Promise.all(
      handles.map((h) => waitFor(h.store, (s) => s.status === "ready", "snapshot")),
    );
    for (const id of threads) await c.sendMessage(id, "/slow");
    await Promise.all(handles.map((h) => waitFor(h.store, streamingIn, "streaming")));
    expect(countTagged(tag)).toBeGreaterThan(0);

    await crashServer(server as ServerProcess);
    // Its token died with it: the next one is known only once the new server says it is ready.
    server = null;
    await waitFor(c.connection, (s) => s.status !== "live", "offline");
    // The agents notice their server is gone and take their children with them.
    await eventually(() => countTagged(tag) === 0, "agents exit with the server");

    server = await startServerProcess();
    await waitFor(c.connection, (s) => s.status === "live", "reconnected");
    const finals = await Promise.all(
      handles.map((h) =>
        waitFor(h.store, (s) => latest(s)?.status === "completed", "completed", 60_000),
      ),
    );
    for (const s of finals) {
      expect(latest(s)?.recoveries).toBe(1);
      expect(Object.values(s.items).some((i) => i.kind === "notice")).toBe(true);
    }
    await waitFor(
      c.shell,
      (s) => threads.every((id) => s.threads[id]?.status === "idle"),
      "threads idle",
    );
  });
});

describe("S21 — the agent process dies", () => {
  it("a notice explains it and the run continues", async () => {
    const { c, threads } = await setup(1);
    const [threadId] = threads as [ThreadId];
    const h = c.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "snapshot");
    await c.sendMessage(threadId, "/slow");
    await waitFor(h.store, streamingIn, "streaming");
    const [pid] = recordedAgents();
    expect(pid).toBeDefined();
    killTree(pid as number);

    const done = await waitFor(
      h.store,
      (s) => latest(s)?.status === "completed",
      "completed",
      60_000,
    );
    expect(latest(done)?.recoveries).toBe(1);
    const notice = Object.values(done.items).find((i) => i.kind === "notice");
    expect(notice?.payload.textKey).toBe("notice.continuing");
  });
});

describe("S13b — force stop", () => {
  it("kills the whole process tree, ends the run interrupted, and the next send works", async () => {
    const { c, threads } = await setup(1);
    const [threadId] = threads as [ThreadId];
    const h = c.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "snapshot");
    await c.sendMessage(threadId, "/hang");
    await waitFor(h.store, streamingIn, "streaming");
    const runId = latest(h.store.getState())?.id as never;
    expect(countTagged(tag)).toBe(2);

    await c.command("run.interrupt", { threadId, runId });
    // The replay script ignores Stop; the run is still going.
    expect(latest(h.store.getState())?.status).toBe("running");
    await c.command("run.interrupt", { threadId, runId, force: true });
    await waitFor(h.store, (s) => latest(s)?.status === "interrupted", "interrupted");
    await eventually(() => countTagged(tag) === 0, "process tree gone");

    await c.sendMessage(threadId, "fresh session");
    await waitFor(h.store, (s) => latest(s)?.status === "completed", "next run", 30_000);
  });
});

describe("S22 — sleep / network loss", () => {
  it("after a long gap the client gets a snapshot, not thousands of events, and the state is right", async () => {
    const wsUrl = `${server?.url.replace("http", "ws")}/ws`;
    const received: ServerMessage[] = [];
    let cut: (() => void) | null = null;
    let asleep = false;
    const inner = webSocketTransport(wsUrl);
    // A transport the test can cut, like a laptop going to sleep: no connection while asleep.
    const transport: TransportFactory = (handlers, ticket) => {
      if (asleep) {
        setTimeout(() => handlers.onClose(), 0);
        return { send: () => {}, close: () => {} };
      }
      const t = inner(
        {
          ...handlers,
          onMessage: (text) => {
            received.push(JSON.parse(text) as ServerMessage);
            handlers.onMessage(text);
          },
        },
        ticket,
      );
      cut = () => t.close();
      return t;
    };
    const c = connect(transport);
    await waitFor(c.connection, (s) => s.status === "live", "live");
    const project = await c.command("project.create", { rootPath: path.join(root, "project") });
    const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
    const created = await c.command("thread.create", { projectId, instanceId: REPLAY_INSTANCE_ID });
    const threadId = (created.status === "accepted" ? created.createdIds[0] : "") as ThreadId;
    const h = c.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "snapshot");
    await c.sendMessage(threadId, "hello");

    // Go away; meanwhile the run finishes and 500+ events happen elsewhere.
    asleep = true;
    (cut as (() => void) | null)?.();
    const ticketResponse = await fetch(`${server?.url}/api/ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${server?.token}` },
    });
    const { ticket } = (await ticketResponse.json()) as { ticket: string };
    const raw = new WebSocket(`${wsUrl}?ticket=${ticket}`);
    await new Promise((resolve) => raw.once("open", resolve));
    raw.send(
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
    let results = 0;
    raw.on("message", (data) => {
      if (JSON.parse(String(data)).type === "commandResult") results += 1;
    });
    for (let i = 0; i < 520; i += 1) {
      raw.send(
        JSON.stringify({
          type: "command",
          command: {
            commandId: `cmd_${randomUUID()
              .replace(/^(.{14})./, "$17")
              .replace(/^(.{19})./, "$18")}`,
            type: "thread.create",
            payload: { projectId, instanceId: REPLAY_INSTANCE_ID, title: `filler ${i}` },
            issuedAt: 0,
          },
        }),
      );
    }
    await eventually(() => results === 520, "filler threads created");
    raw.close();

    received.length = 0;
    asleep = false;
    c.probe();
    await waitFor(c.connection, (s) => s.status === "live", "reconnected");
    const shell = await waitFor(
      c.shell,
      (s) => Object.keys(s.threads).length >= 521,
      "shell caught up",
    );
    const resetSnapshot = received.find(
      (m) => m.type === "snapshot" && m.subscriptionId === "shell" && m.reset,
    );
    expect(resetSnapshot).toBeDefined();
    expect(received.filter((m) => m.type === "events").length).toBeLessThan(50);
    expect(shell.threads[threadId]).toBeDefined();
    const done = await waitFor(h.store, (s) => latest(s)?.status === "completed", "run completed");
    expect(Object.values(done.runs)).toHaveLength(1);
  });
});
