import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ProjectActionId, ProjectId } from "@codeforge/contracts";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, it } from "vitest";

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
  root = await mkdtemp(path.join(tmpdir(), "codeforge-actions-"));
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

describe("S38 — project actions across clients", () => {
  it("shows every client the same actions in the same order", async () => {
    const other = createClient({
      transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
      getTicket: httpTicketSource(server.url, () => server.localToken),
      appVersion: "e2e",
      frameMs: 1,
    });
    await waitFor(other.connection, (s) => s.status === "live", "second client live");
    await waitFor(other.shell, (s) => s.loaded, "second shell");
    const project = await client.command("project.create", {
      rootPath: path.join(root, "project"),
    });
    const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
    const ids: ProjectActionId[] = [];
    for (const label of ["dev server", "test"]) {
      const created = await client.command("projectAction.create", {
        projectId,
        label,
        command: `echo ${label}`,
      });
      if (created.status === "accepted") ids.push(created.createdIds[0] as ProjectActionId);
    }
    const order = (s: {
      actions: Readonly<Record<string, { label: string; sortOrder: number }>>;
    }) =>
      Object.values(s.actions)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((a) => a.label)
        .join(",");
    await waitFor(other.shell, (s) => order(s) === "dev server,test", "both actions");
    await client.command("projectAction.reorder", {
      projectId,
      orderedActionIds: [...ids].reverse(),
    });
    await waitFor(other.shell, (s) => order(s) === "test,dev server", "the new order");
    other.close();
  });
});
