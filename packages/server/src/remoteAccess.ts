import { connect } from "node:net";
import { homedir, hostname, networkInterfaces, userInfo } from "node:os";
import type { RemoteAccess } from "@codeforge/contracts";
import { runCli } from "./services/cli.ts";

/** How to run a CLI (tests run a stand-in script). */
interface Cli {
  file: string;
  prefix: string[];
}

export interface RemoteAccessDeps {
  /** The port the app's server listens on, once it does. */
  port(): number;
  /** The server listens on loopback only. */
  loopback: boolean;
  tls: boolean;
  /** Tailscale CLIs to try in order; by default the one on PATH, then the macOS app's. */
  tailscale?: Cli[];
  /** Where to look for this computer's SSH server. */
  ssh?: { host: string; port: number };
}

export interface RemoteAccessHelpers {
  /** What other devices can use to reach this server, checked now (M8). */
  describe(): Promise<RemoteAccess>;
  /** The tailnet address forwarding here, checked at most every few seconds. */
  serveUrl(): Promise<string | null>;
  /** That address's origin, from the last check: pages it serves are this app's own (08). */
  serveOrigins(): readonly string[];
}

const DEFAULT_TAILSCALE: Cli[] = [
  { file: "tailscale", prefix: [] },
  { file: "/Applications/Tailscale.app/Contents/MacOS/Tailscale", prefix: [] },
];
const SERVE_CACHE_MS = 5000;
const LOOPBACK_NAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function json(text: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(text) as unknown;
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};

/**
 * The HTTPS address Tailscale Serve gives this server, from `tailscale serve status --json`:
 * a web handler whose proxy target is this port on loopback.
 */
export function serveUrlFrom(status: Record<string, unknown>, port: number): string | null {
  for (const [hostPort, site] of Object.entries(record(status.Web))) {
    for (const handler of Object.values(record(record(site).Handlers))) {
      const proxy = record(handler).Proxy;
      if (typeof proxy !== "string") continue;
      try {
        const target = new URL(proxy.replace(/^https\+insecure:/, "https:"));
        if (LOOPBACK_NAMES.has(target.hostname) && Number(target.port) === port) {
          return `https://${hostPort.replace(/:443$/, "")}`;
        }
      } catch {}
    }
  }
  return null;
}

/** Whether something accepts connections on the SSH port, without speaking to it. */
function listening(host: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(700, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}

/** This computer's IPv4 addresses on its networks (not loopback). */
function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((a) => a !== undefined && a.family === "IPv4" && !a.internal)
    .map((a) => (a as { address: string }).address);
}

/**
 * Helpers for reaching CodeForge from other devices (M8): Tailscale Serve, which puts the
 * loopback server on the user's tailnet with HTTPS, and an SSH tunnel. CodeForge only reads
 * their state and shows the commands; the user runs them, so it never changes their network.
 */
export function createRemoteAccess(deps: RemoteAccessDeps): RemoteAccessHelpers {
  const candidates = deps.tailscale ?? DEFAULT_TAILSCALE;
  const cwd = homedir();
  let cached: { at: number; url: string | null } | null = null;

  /** The first Tailscale CLI that runs, and what it says. */
  async function tailscale(args: string[]): Promise<{ found: boolean; out: string; ok: boolean }> {
    for (const cli of candidates) {
      const result = await runCli(cli.file, [...cli.prefix, ...args], { cwd, timeoutMs: 8000 });
      if (result.missing) continue;
      return { found: true, out: result.stdout, ok: result.code === 0 };
    }
    return { found: false, out: "", ok: false };
  }

  async function serve(): Promise<string | null> {
    const status = await tailscale(["serve", "status", "--json"]);
    const parsed = status.ok ? json(status.out) : null;
    const url = parsed ? serveUrlFrom(parsed, deps.port()) : null;
    cached = { at: Date.now(), url };
    return url;
  }

  async function tailnet(): Promise<RemoteAccess["tailscale"]> {
    const status = await tailscale(["status", "--json"]);
    if (!status.found) return { state: "missing", dnsName: null, ips: [], serveUrl: null };
    const parsed = json(status.out);
    const self = record(parsed?.Self);
    const running = parsed?.BackendState === "Running";
    const dnsName =
      typeof self.DNSName === "string" && self.DNSName ? self.DNSName.replace(/\.$/, "") : null;
    const ips = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs.map(String) : [];
    return {
      state: running ? "running" : "stopped",
      dnsName,
      ips,
      serveUrl: running ? await serve() : null,
    };
  }

  return {
    async describe() {
      const ssh = deps.ssh ?? { host: "127.0.0.1", port: 22 };
      const [tailscaleState, sshOpen] = await Promise.all([
        tailnet(),
        listening(ssh.host, ssh.port),
      ]);
      return {
        port: deps.port(),
        loopback: deps.loopback,
        tls: deps.tls,
        tailscale: tailscaleState,
        ssh: { user: userInfo().username, host: hostname(), listening: sshOpen },
        lanAddresses: lanAddresses(),
      };
    },
    async serveUrl() {
      if (cached && Date.now() - cached.at < SERVE_CACHE_MS) return cached.url;
      return serve();
    },
    serveOrigins: () => (cached?.url ? [cached.url] : []),
  };
}
