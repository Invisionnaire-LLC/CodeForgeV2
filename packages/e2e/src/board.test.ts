import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { Board, ProjectId } from "@codeforge/contracts";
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
const clients: CodeForgeClient[] = [];

const start = () =>
  startServer({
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

async function connect(): Promise<CodeForgeClient> {
  const client = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  clients.push(client);
  await waitFor(client.connection, (s) => s.status === "live", "live");
  await waitFor(client.shell, (s) => s.loaded, "shell");
  return client;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-board-"));
  await mkdir(path.join(root, "data"));
  await mkdir(path.join(root, "project"));
  server = await start();
});

afterEach(async () => {
  for (const client of clients.splice(0)) client.close();
  await server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const board: Board = {
  version: 1,
  tiles: [
    { id: "t1", x: 3, y: 0, w: 6, h: 12, modules: [{ id: "m1", kind: "chat" }], active: 0 },
    {
      id: "t2",
      x: 9,
      y: 0,
      w: 3,
      h: 8,
      modules: [
        { id: "m2", kind: "changes" },
        { id: "m3", kind: "files" },
      ],
      active: 1,
    },
    { id: "t3", x: 0, y: 0, w: 3, h: 2, modules: [{ id: "m4", kind: "usage" }], active: 0 },
  ],
};

describe("module board (decision 182)", () => {
  it("a board set by one client reaches another and survives a restart", async () => {
    const a = await connect();
    const b = await connect();
    const created = await a.command("project.create", { rootPath: path.join(root, "project") });
    const projectId = (created.status === "accepted" ? created.createdIds[0] : "") as ProjectId;
    await waitFor(b.shell, (s) => s.projects[projectId]?.board === null, "no board yet");

    expect(await a.command("project.setBoard", { projectId, board })).toMatchObject({
      status: "accepted",
    });
    const seen = await waitFor(b.shell, (s) => s.projects[projectId]?.board !== null, "board");
    expect(seen.projects[projectId]?.board).toEqual(board);

    for (const client of clients.splice(0)) client.close();
    await server.close();
    server = await start();
    const c = await connect();
    expect(c.shell.getState().projects[projectId]?.board).toEqual(board);
  });
});
