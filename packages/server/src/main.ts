#!/usr/bin/env node
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { DeviceId } from "@codeforge/contracts";
import { MIN_PEER_PROTOCOL_VERSION, PROTOCOL_VERSION } from "@codeforge/contracts";
import { createIdGenerator, noopLogger, systemClock, systemScheduler } from "@codeforge/shared";
import pkg from "../package.json" with { type: "json" };
import { startServer } from "./app.ts";
import { createAuth } from "./auth/auth.ts";
import { buildKind } from "./buildInfo.ts";
import { loadServerConfig, type ServerConfig } from "./config.ts";
import { describeDataDirError, ensureDataDirectory } from "./dataDir.ts";
import { consoleSink } from "./logging/consoleSink.ts";
import { createLogger } from "./logging/logger.ts";
import { createRotatingFileSink } from "./logging/rotatingFile.ts";
import { runThemeMcp } from "./themeMcp.ts";

// On Electron's Node, .asar files read as folders, which breaks deleting worktrees that hold one
// (11, process traps). The server never needs that.
if (process.versions.electron) (process as { noAsar?: boolean }).noAsar = true;

const usage = `Usage: codeforge-server <command> [options]

Commands:
  serve     Start the server
  pair      Print a one-time link that signs a browser in (works while the server runs)
  devices   List paired devices; "devices revoke <id>" cuts one off
  version   Print version, protocol and data directory
  mcp       Serve the themes MCP server on stdin and stdout, for Claude Desktop and other apps

Options:
  --data-dir <path>     Data directory (default: per-user app data; env CODEFORGE_HOME)
  --host <address>      Bind address (default 127.0.0.1; env CODEFORGE_HOST)
  --port <number>       Port (default 4319; env CODEFORGE_PORT)
  --log-level <level>   debug | info | warn | error (env CODEFORGE_LOG_LEVEL)
  --allow-lan           Listen beyond loopback without TLS (env CODEFORGE_ALLOW_LAN=1)
  --tls-cert <file>     Serve HTTPS/WSS with this certificate (env CODEFORGE_TLS_CERT)
  --tls-key <file>      ...and its private key (env CODEFORGE_TLS_KEY)
  --ready-json          Print CODEFORGE_READY {url, token} when ready (desktop shell)
  --exit-with-parent    Exit when stdin closes (desktop shell)
  --web-dir <path>      The built web client to serve
`;

const isLoopback = (host: string) => host === "127.0.0.1" || host === "::1" || host === "localhost";

/** Dev serves the web dev server's origin too; it proxies /ws to this server. */
const DEV_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];

async function serve(config: ServerConfig): Promise<number> {
  const dataDir = config.dataDir.path;
  // Never beyond loopback by default; plain HTTP on a network needs an explicit yes (08).
  if (!isLoopback(config.host) && !config.allowLan && !config.tls) {
    console.error(
      `Refusing to listen on ${config.host}: that exposes CodeForge to your network without TLS.\n` +
        "Pass --allow-lan (or set CODEFORGE_ALLOW_LAN=1) if you trust this network.",
    );
    return 2;
  }
  const claimed = await ensureDataDirectory(dataDir, config.buildKind, systemClock.now());
  if (!claimed.ok) {
    console.error(describeDataDirError(claimed.error));
    return 1;
  }
  const file = createRotatingFileSink({
    filePath: path.join(dataDir, "logs", "server.log"),
    maxBytes: 10 * 1024 * 1024,
    maxFiles: 5,
  });
  const logger = createLogger({
    level: config.logLevel,
    clock: systemClock,
    sinks: config.buildKind === "dev" ? [file.write, consoleSink] : [file.write],
  });

  const bundled = config.webDir ?? path.resolve(import.meta.dirname, "../../web/dist");
  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer({
      dataDir,
      buildKind: config.buildKind,
      host: config.host,
      port: config.port,
      webDir: existsSync(path.join(bundled, "index.html")) ? bundled : null,
      tls: config.tls,
      extraOrigins: config.buildKind === "dev" ? DEV_ORIGINS : [],
      clock: systemClock,
      scheduler: systemScheduler,
      logger,
      recordFixturesDir: process.env.CODEFORGE_RECORD_FIXTURES,
      // Crash drills and tests: back each replay session with a real agent process.
      replay: { withAgentProcess: process.env.CODEFORGE_REPLAY_PROCESS === "1" },
      // Claude accounts' usage windows from Anthropic (decision 256), never in replay-only runs.
      claudeLimits: process.env.CODEFORGE_PROVIDERS !== "replay",
      mcpIcons: process.env.CODEFORGE_PROVIDERS !== "replay",
      // The MCP servers set up here for Claude (decision 280), never in replay-only runs.
      localMcp: process.env.CODEFORGE_PROVIDERS !== "replay",
      skills: process.env.CODEFORGE_PROVIDERS !== "replay",
      themeFolder: true,
      claudeInstructions: process.env.CODEFORGE_PROVIDERS !== "replay",
      // Tests that must never touch the machine's provider CLIs (not even passive checks).
      ...(process.env.CODEFORGE_PROVIDERS === "replay"
        ? { clis: { claude: null, codex: null } }
        : {}),
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    logger.error("startup failed", { error });
    await file.close();
    return 1;
  }
  logger.info("ready", { url: server.url, dataDir });
  if (!isLoopback(config.host) && !config.tls) {
    logger.warn("listening beyond loopback without TLS", { host: config.host });
    console.warn(
      "WARNING: CodeForge is reachable from your network over plain HTTP. Pair only devices you trust.",
    );
  }
  if (config.readyJson) {
    // A pipe only the parent reads: the token never appears in arguments or files (08).
    console.log(
      `CODEFORGE_READY ${JSON.stringify({ url: server.url, token: server.localToken, dataDir })}`,
    );
  } else {
    console.log(`CodeForge server listening on ${server.url}`);
    const offer = server.auth.createPairing({
      by: null,
      label: "Browser on this computer",
      scopes: ["read", "run", "files-write", "terminal", "admin"],
      modeCeiling: "full-access",
      ttlSeconds: 600,
    });
    console.log(
      `Sign in a browser on this computer (link valid 10 minutes, once):\n  ${server.url}/pair#code=${offer.code}`,
    );
  }

  await new Promise<void>((resolve) => {
    process.once("SIGINT", resolve);
    process.once("SIGTERM", resolve);
    if (config.exitWithParent) {
      process.stdin.on("end", resolve);
      process.stdin.on("close", resolve);
      process.stdin.resume();
    }
  });
  logger.info("shutting down");
  await server.close();
  await file.close();
  return 0;
}

/** Opens the data directory's database directly (the server may be running: WAL allows it). */
async function openForCli(config: ServerConfig) {
  const file = path.join(config.dataDir.path, "codeforge.db");
  if (!existsSync(file)) {
    console.error(`No CodeForge data at ${config.dataDir.path}. Start the server once first.`);
    return null;
  }
  const db = new DatabaseSync(file);
  db.exec("PRAGMA busy_timeout = 5000");
  const auth = createAuth({
    db,
    clock: systemClock,
    ids: createIdGenerator(systemClock),
    logger: noopLogger,
  });
  return { db, auth };
}

/** `pair`: a one-time sign-in link for the first browser of a headless server (08). */
async function pairCommand(config: ServerConfig): Promise<number> {
  const opened = await openForCli(config);
  if (!opened) return 1;
  try {
    const offer = opened.auth.createPairing({
      by: null,
      label: "Paired from the command line",
      scopes: ["read", "run", "files-write", "terminal", "admin"],
      modeCeiling: "full-access",
      ttlSeconds: 600,
    });
    const host = isLoopback(config.host) || config.host === "0.0.0.0" ? "127.0.0.1" : config.host;
    console.log(`Pairing code: ${offer.code} (valid 10 minutes, once)`);
    console.log(`Open: http://${host}:${config.port}/pair#code=${offer.code}`);
    return 0;
  } finally {
    opened.db.close();
  }
}

/** `devices` lists; `devices revoke <id>` cuts a device off (its sockets close within seconds). */
async function devicesCommand(config: ServerConfig, args: readonly string[]): Promise<number> {
  const opened = await openForCli(config);
  if (!opened) return 1;
  try {
    if (args[0] === "revoke" && args[1]) {
      opened.auth.revoke(null, args[1] as DeviceId);
      console.log(`Revoked ${args[1]}.`);
      return 0;
    }
    for (const d of opened.auth.list(null).devices) {
      console.log(
        `${d.id}  ${d.kind.padEnd(6)}  ${d.label}  [${d.scopes.join(", ")}] ceiling ${d.modeCeiling}`,
      );
    }
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    opened.db.close();
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  const config = loadServerConfig({
    argv: rest,
    env: process.env,
    platform: process.platform,
    homeDir: homedir(),
    buildKind,
  });
  if (!config.ok) {
    console.error(config.error.message);
    console.error(usage);
    return 2;
  }

  switch (command) {
    case "serve":
      return serve(config.value);
    case "pair":
      return pairCommand(config.value);
    case "devices":
      return devicesCommand(
        config.value,
        rest.filter((a) => !a.startsWith("--")),
      );
    case "mcp":
      return runThemeMcp(config.value.dataDir.path);
    case "version":
      console.log(`codeforge-server ${pkg.version} (${buildKind} build)`);
      console.log(`protocol ${PROTOCOL_VERSION} (accepts peers >= ${MIN_PEER_PROTOCOL_VERSION})`);
      console.log(`node ${process.version} on ${process.platform}-${process.arch}`);
      console.log(`data ${config.value.dataDir.path} (from ${config.value.dataDir.source})`);
      return 0;
    case undefined:
    case "help":
    case "--help":
      console.log(usage);
      return command === undefined ? 2 : 0;
    default:
      console.error(`Unknown command: ${command}\n`);
      console.error(usage);
      return 2;
  }
}

process.exitCode = await main(process.argv.slice(2));
