import { mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  uploadAccountIcon,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { PairingOffer } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

let root: string;
let server: RunningServer;
let client: CodeForgeClient;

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

const connect = async () => {
  client = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  await new Promise<void>((resolve) => {
    const off = client.connection.subscribe((s) => {
      if (s.status !== "live") return;
      off();
      resolve();
    });
    if (client.connection.getState().status === "live") resolve();
  });
};

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-icons-"));
  await mkdir(path.join(root, "data"));
  server = await start();
  await connect();
});

afterEach(async () => {
  client.close();
  await server.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const png = (extra = 0) =>
  new Blob([Buffer.from("89504e470d0a1a0a0000000d4948445200", "hex"), new Uint8Array([extra])], {
    type: "image/png",
  });

describe("account images (decision 251)", () => {
  it("an admin stores one, an account wears it, and anyone with its name can load it", async () => {
    const saved = await uploadAccountIcon(server.url, server.localToken, png());
    if (!saved.ok) throw new Error(saved.message);
    expect(saved.file).toMatch(/^[0-9a-f]{64}\.png$/);
    const accepted = await client.command("instance.update", {
      instanceId: REPLAY_INSTANCE_ID,
      mark: { kind: "image", file: saved.file },
    });
    expect(accepted.status).toBe("accepted");
    const served = await fetch(`${server.url}/api/account-icons/${saved.file}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await fetch(`${server.url}/api/account-icons/${"c".repeat(64)}.png`)).status).toBe(404);
  });

  it("refuses an upload from a device that is not signed in or not an admin, and a non-image", async () => {
    expect(await uploadAccountIcon(server.url, null, png())).toMatchObject({
      ok: false,
      code: "unauthenticated",
    });
    const offer = (await client.call("device.createPairing", {
      scopes: ["read", "run"],
    })) as PairingOffer;
    const paired = (await (
      await fetch(`${server.url}/api/pair`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: offer.code, label: "Phone" }),
      })
    ).json()) as { token: string };
    expect(await uploadAccountIcon(server.url, paired.token, png())).toMatchObject({
      ok: false,
      code: "permission_denied",
    });
    expect(
      await uploadAccountIcon(
        server.url,
        server.localToken,
        new Blob(["<svg/>"], { type: "image/svg+xml" }),
      ),
    ).toMatchObject({ ok: false, code: "attachment_type_unsupported" });
  });

  it("deletes the images no account wears when the server starts", async () => {
    const worn = await uploadAccountIcon(server.url, server.localToken, png(1));
    const dropped = await uploadAccountIcon(server.url, server.localToken, png(2));
    if (!worn.ok || !dropped.ok) throw new Error("not stored");
    await client.command("instance.update", {
      instanceId: REPLAY_INSTANCE_ID,
      mark: { kind: "image", file: worn.file },
    });
    client.close();
    await server.close();
    server = await start();
    await connect();
    expect(await readdir(path.join(root, "data", "account-icons"))).toEqual([worn.file]);
  });
});
