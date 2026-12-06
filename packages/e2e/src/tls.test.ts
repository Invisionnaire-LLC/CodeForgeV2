import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { request } from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import WebSocket from "ws";

/** A throwaway self-signed certificate for 127.0.0.1, or null where openssl is not installed. */
function makeCertificate(dir: string): { cert: string; key: string } | null {
  const cert = path.join(dir, "cert.pem");
  const key = path.join(dir, "key.pem");
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-keyout",
        key,
        "-out",
        cert,
        "-days",
        "1",
        "-subj",
        "/CN=127.0.0.1",
        "-addext",
        "subjectAltName=IP:127.0.0.1",
      ],
      { stdio: "ignore", windowsHide: true },
    );
    return { cert, key };
  } catch {
    return null;
  }
}

let root: string;
let server: RunningServer | null = null;
let ca: Buffer;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-tls-"));
  await mkdir(path.join(root, "data"));
  const files = makeCertificate(root);
  if (!files) return;
  ca = readFileSync(files.cert);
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
    clis: { claude: null, codex: null },
    tls: { certPath: files.cert, keyPath: files.key },
  });
});

afterAll(async () => {
  await server?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function post(url: string, token: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      { method: "POST", ca, headers: { authorization: `Bearer ${token}` } },
      (res) => {
        let body = "";
        res.on("data", (chunk: Buffer) => {
          body += chunk.toString();
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("error", reject);
    req.end();
  });
}

describe("TLS (08, transport security)", () => {
  it("serves HTTPS and WSS with the user's certificate", async (ctx) => {
    if (!server) ctx.skip();
    const running = server as RunningServer;
    expect(running.url.startsWith("https://")).toBe(true);
    const ticket = await post(`${running.url}/api/ticket`, running.localToken);
    expect(ticket.status).toBe(200);
    const { ticket: value } = JSON.parse(ticket.body) as { ticket: string };
    const socket = new WebSocket(`${running.url.replace("https", "wss")}/ws?ticket=${value}`, {
      ca,
    });
    // The upgrade over TLS succeeds with a ticket fetched over HTTPS.
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", reject);
    });
    socket.close();
    await new Promise((resolve) => socket.once("close", resolve));
  });
});
