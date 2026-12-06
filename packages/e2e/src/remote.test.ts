import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CodeForgeClient,
  createClient,
  httpTicketSource,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { PairingOffer, RemoteAccess } from "@codeforge/contracts";
import { type RunningServer, startServer } from "@codeforge/server";
import { noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/** A stand-in `tailscale`: it answers `status --json` and `serve status --json` from a file. */
const SCRIPT = [
  "import { readFileSync } from 'node:fs';",
  "const [config, ...args] = process.argv.slice(2);",
  "const fake = JSON.parse(readFileSync(config, 'utf8'));",
  "if (args[0] === 'status') { if (!fake.status) { console.error('not running'); process.exit(1); } console.log(JSON.stringify(fake.status)); process.exit(0); }",
  "if (args[0] === 'serve') { console.log(JSON.stringify(fake.serve ?? {})); process.exit(0); }",
  "process.exit(2);",
].join("\n");

let root: string;
let server: RunningServer;
let client: CodeForgeClient;
let sshServer: Server;
let sshPort: number;
let config: string;

const tailnet = (port: number) => ({
  status: {
    BackendState: "Running",
    Self: { DNSName: "box.tail1234.ts.net.", TailscaleIPs: ["100.101.102.103", "fd7a::1"] },
  },
  serve: {
    TCP: { "443": { HTTPS: true } },
    Web: {
      "box.tail1234.ts.net:443": { Handlers: { "/": { Proxy: `http://127.0.0.1:${port}` } } },
    },
  },
});

async function boot(tailscale: { file: string; prefix: string[] }[]) {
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
    remote: { tailscale, ssh: { host: "127.0.0.1", port: sshPort } },
  });
  client = createClient({
    transport: webSocketTransport(`${server.url.replace("http", "ws")}/ws`),
    getTicket: httpTicketSource(server.url, () => server.localToken),
    appVersion: "e2e",
    frameMs: 1,
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("client never connected")), 10_000);
    const check = () => {
      if (client.connection.getState().status !== "live") return false;
      clearTimeout(timer);
      off();
      resolve();
      return true;
    };
    const off = client.connection.subscribe(check);
    check();
  });
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-remote-"));
  await mkdir(path.join(root, "data"));
  config = path.join(root, "tailscale.json");
  await writeFile(path.join(root, "tailscale.mjs"), SCRIPT);
  // Something listening where SSH would be.
  sshServer = createServer((socket) => socket.end());
  await new Promise<void>((resolve) => sshServer.listen(0, "127.0.0.1", () => resolve()));
  sshPort = (sshServer.address() as { port: number }).port;
});

afterEach(async () => {
  client?.close();
  await server?.close();
  await new Promise<void>((resolve) => sshServer.close(() => resolve()));
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const fakeCli = () => [
  { file: process.execPath, prefix: [path.join(root, "tailscale.mjs"), config] },
];

describe("Tailscale and SSH helpers (M8)", () => {
  it("finds Tailscale Serve forwarding here: pairing links and the tailnet origin use it", async () => {
    await writeFile(config, JSON.stringify({ status: null }));
    await boot(fakeCli());
    const port = Number(new URL(server.url).port);
    await writeFile(config, JSON.stringify(tailnet(port)));

    const access = (await client.call("server.remoteAccess", {})) as RemoteAccess;
    expect(access).toMatchObject({
      port,
      loopback: true,
      tls: false,
      tailscale: {
        state: "running",
        dnsName: "box.tail1234.ts.net",
        ips: ["100.101.102.103", "fd7a::1"],
        serveUrl: "https://box.tail1234.ts.net",
      },
      ssh: { listening: true },
    });
    expect(access.ssh.user).not.toBe("");
    // Addresses for a Twingate Resource: this computer's own, never loopback.
    expect(Array.isArray(access.lanAddresses)).toBe(true);
    for (const address of access.lanAddresses) {
      expect(address).toMatch(/^\d+\.\d+\.\d+\.\d+$/);
      expect(address.startsWith("127.")).toBe(false);
    }

    const offer = (await client.call("device.createPairing", {})) as PairingOffer;
    expect(offer.urls[0]).toMatch(/^https:\/\/box\.tail1234\.ts\.net\/pair#code=/);
    expect(offer.loopbackOnly).toBe(false);

    // A page served through Tailscale Serve is this app's own; other sites stay refused.
    const ticket = (origin: string) =>
      fetch(`${server.url}/api/ticket`, {
        method: "POST",
        headers: { authorization: `Bearer ${server.localToken}`, origin },
      });
    expect((await ticket("https://box.tail1234.ts.net")).status).toBe(200);
    expect((await ticket("https://evil.example")).status).toBe(403);
  });

  it("says when Tailscale is missing or stopped, and when nothing accepts SSH", async () => {
    await writeFile(config, JSON.stringify({ status: null }));
    await boot([{ file: path.join(root, "no-such-tailscale"), prefix: [] }]);
    await new Promise<void>((resolve) => sshServer.close(() => resolve()));
    sshServer = createServer();
    const missing = (await client.call("server.remoteAccess", {})) as RemoteAccess;
    expect(missing.tailscale).toEqual({ state: "missing", dnsName: null, ips: [], serveUrl: null });
    expect(missing.ssh.listening).toBe(false);
    const offer = (await client.call("device.createPairing", {})) as PairingOffer;
    expect(offer.loopbackOnly).toBe(true);
    client.close();
    await server.close();

    // Installed but signed out: no serve address, even if a stale one is configured.
    await writeFile(
      config,
      JSON.stringify({ status: { BackendState: "NeedsLogin", Self: {} }, serve: tailnet(1).serve }),
    );
    await boot(fakeCli());
    const stopped = (await client.call("server.remoteAccess", {})) as RemoteAccess;
    expect(stopped.tailscale).toEqual({ state: "stopped", dnsName: null, ips: [], serveUrl: null });
  });
});
