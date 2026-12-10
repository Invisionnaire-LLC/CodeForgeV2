import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient, httpTicketSource, webSocketTransport } from "@codeforge/client-runtime";
import { type ServerOptions, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const AGENT = fileURLToPath(new URL("./fixtures/fake-acp-agent.mjs", import.meta.url));

let root: string;
let blocker: Server | null = null;

const options = (port: number): ServerOptions => ({
  dataDir: path.join(root, "data"),
  buildKind: "dev",
  host: "127.0.0.1",
  port,
  webDir: null,
  extraOrigins: [],
  clock: systemClock,
  scheduler: systemScheduler,
  logger: noopLogger,
  replay: { startDelayMs: 5, chunkDelayMs: 1 },
  clis: { claude: null, codex: null },
  batchWindowMs: 10,
});

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-startup-"));
  await mkdir(path.join(root, "data"));
});

afterEach(async () => {
  await new Promise<void>((resolve) => (blocker ? blocker.close(() => resolve()) : resolve()));
  blocker = null;
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("a server that cannot start", () => {
  it("fails on a busy port without its account checks reading the closed database", async () => {
    // An ACP account: each start probes its agent, an answer that arrives after a moment.
    const first = await startServer(options(0));
    const client = createClient({
      transport: webSocketTransport(`${first.url.replace("http", "ws")}/ws`),
      getTicket: httpTicketSource(first.url, () => first.localToken),
      appVersion: "e2e",
      frameMs: 1,
    });
    const added = await client.command("instance.add", {
      kind: "acp:custom",
      label: "Fake agent",
      binaryPath: process.execPath,
      launchArgs: [AGENT],
    });
    expect(added.status).toBe("accepted");
    client.close();
    await first.close();

    blocker = createServer();
    const port = await new Promise<number>((resolve) => {
      blocker?.listen(0, "127.0.0.1", () => {
        const address = blocker?.address();
        resolve(typeof address === "object" && address ? address.port : 0);
      });
    });
    await expect(startServer(options(port))).rejects.toThrow(/EADDRINUSE/);

    // The agent probe started before the port failed now answers. Before decision 274 it read
    // the closed database and crashed the process ("statement has been finalized").
    await new Promise((resolve) => setTimeout(resolve, 1500));

    // Everything was let go: the same data folder starts again.
    const again = await startServer(options(0));
    await again.close();
  });
});
