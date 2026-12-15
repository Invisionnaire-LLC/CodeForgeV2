import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import {
  type FilesImageResult,
  type ImageUrls,
  keptImages,
  type ProjectId,
  type ThreadId,
} from "@codeforge/contracts";
import { CODEX_INSTANCE_ID } from "@codeforge/core";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

interface StoreApi<T> {
  getState(): T;
  subscribe(listener: (state: T) => void): () => void;
}

function waitFor<T>(store: StoreApi<T>, test: (s: T) => boolean, what: string, ms = 15_000) {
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

const FAKE = fileURLToPath(new URL("./fixtures/fake-codex.mjs", import.meta.url));
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

let root: string;
let server: RunningServer;
let client: CodeForgeClient;

// The stand-in is a script with a shebang line, which Windows does not start.
describe.skipIf(process.platform === "win32")("images Codex reports (decision 329)", () => {
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "codeforge-images-"));
    for (const dir of ["data", "project"]) await mkdir(path.join(root, dir));
    const codex = path.join(root, "codex");
    await writeFile(codex, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`);
    await chmod(codex, 0o755);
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
      clis: { claude: null, codex: { path: codex, version: "0.177.0", supported: true } },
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

  it("shows what the agent looked at, made and got from a tool, after the files are gone", async () => {
    const shot = path.join(root, "shot.png");
    await writeFile(shot, PNG);
    const script = path.join(root, "turn.json");
    await writeFile(
      script,
      JSON.stringify([
        { type: "imageView", id: "v", path: shot },
        {
          type: "imageGeneration",
          id: "g",
          status: "completed",
          revisedPrompt: "A logo",
          result: PNG.toString("base64"),
        },
        {
          type: "mcpToolCall",
          id: "m",
          server: "unityMCP",
          tool: "manage_camera",
          status: "completed",
          result: { content: [{ type: "image", data: PNG.toString("base64") }] },
        },
        { type: "agentMessage", id: "a", text: `![Shot](${shot})` },
      ]),
    );
    const project = await client.command("project.create", {
      rootPath: path.join(root, "project"),
    });
    const projectId = (project.status === "accepted" ? project.createdIds[0] : "") as ProjectId;
    const created = await client.command("thread.create", {
      projectId,
      instanceId: CODEX_INSTANCE_ID,
    });
    const threadId = (created.status === "accepted" ? created.createdIds[0] : "") as ThreadId;
    const h = client.openThread(threadId);
    await waitFor(h.store, (s) => s.status === "ready", "thread");
    expect((await client.sendMessage(threadId, script)).status).toBe("accepted");
    const done = await waitFor(
      h.store,
      (s) => Object.values(s.runs).some((r) => r.status === "completed"),
      "completed",
    );
    const tools = Object.values(done.items)
      .filter((i) => i.kind === "tool-call")
      .sort((a, b) => a.sequence - b.sequence);
    expect(tools.map((i) => i.payload.name)).toEqual([
      "View image",
      "Generate image",
      "unityMCP: manage_camera",
    ]);
    const images = tools.flatMap((i) => keptImages(i.payload));
    expect(images).toHaveLength(3);

    await rm(shot);
    const image = images[0]?.image ?? "";
    const { urls } = (await client.call("image.urls", { images: [image] })) as ImageUrls;
    const served = await fetch(`${server.url}${urls[image]}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await served.arrayBuffer()).equals(PNG)).toBe(true);

    // The reply names a file that is gone: the copy kept when the agent looked at it is shown.
    const { url } = (await client.call("files.image", {
      threadId,
      path: shot,
    })) as FilesImageResult;
    expect((await fetch(`${server.url}${url}`)).status).toBe(200);
    // A file the agent never reported is refused as before.
    await expect(
      client.call("files.image", { threadId, path: path.join(root, "other.png") }),
    ).rejects.toThrow();
    h.release();

    // With the thread deleted, its copies answer to its id no more.
    expect((await client.command("thread.delete", { threadId })).status).toBe("accepted");
    await expect(client.call("files.image", { threadId, path: shot })).rejects.toThrow();
  });
});
