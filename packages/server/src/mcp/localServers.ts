import path from "node:path";
import type { LocalMcpSource } from "@codeforge/contracts";
import type { LocalMcpConfig } from "@codeforge/core";
import type { Logger } from "@codeforge/shared";

/** A server set up for Claude on this machine, with the configuration that runs it (decision 280). */
export interface LocalMcpEntry {
  name: string;
  source: LocalMcpSource;
  transport: "local" | "remote";
  /** Holds secrets (env values, headers): it never leaves the server. */
  config: LocalMcpConfig;
}

const MAX_SERVERS = 100;
const MAX_NAME = 200;
/** CodeForge's own tool server's name (`agentTools.ts`): a file's server of that name is dropped. */
const OWN_SERVER = "codeforge";

/** Where Claude Code and the Claude desktop app keep their MCP servers, Claude Code first. */
export function localMcpFiles(
  home: string,
  platform: NodeJS.Platform,
  appData: string | undefined,
): { source: LocalMcpSource; file: string }[] {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const desktopDir =
    platform === "win32"
      ? join(appData ?? join(home, "AppData", "Roaming"), "Claude")
      : platform === "darwin"
        ? join(home, "Library", "Application Support", "Claude")
        : join(home, ".config", "Claude");
  return [
    { source: "claude-code", file: join(home, ".claude.json") },
    { source: "claude-desktop", file: join(desktopDir, "claude_desktop_config.json") },
  ];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Only the string values of a map; anything else in it is dropped. */
function strings(v: unknown): Record<string, string> | undefined {
  if (!isRecord(v)) return undefined;
  const out = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string"));
  return Object.keys(out).length > 0 ? (out as Record<string, string>) : undefined;
}

/** One file entry as something the SDK can run, or null when it cannot run. */
function configOf(raw: unknown): LocalMcpConfig | null {
  if (!isRecord(raw)) return null;
  const type =
    raw.type ?? (typeof raw.url === "string" && raw.command === undefined ? "http" : "stdio");
  if (type === "stdio") {
    if (typeof raw.command !== "string" || raw.command.length === 0) return null;
    const args = Array.isArray(raw.args)
      ? raw.args.filter((a): a is string => typeof a === "string")
      : undefined;
    const env = strings(raw.env);
    return {
      type: "stdio",
      command: raw.command,
      ...(args && args.length > 0 ? { args } : {}),
      ...(env ? { env } : {}),
    };
  }
  if (type === "http" || type === "sse") {
    if (typeof raw.url !== "string" || raw.url.length === 0) return null;
    const headers = strings(raw.headers);
    return { type, url: raw.url, ...(headers ? { headers } : {}) };
  }
  return null;
}

/**
 * The MCP servers in Claude Code's and the Claude desktop app's settings, read only. A missing
 * file gives none; a broken one gives none and a warning that names the file, never its contents.
 * A desktop server whose name Claude Code already uses gets `_desktop` added.
 */
export function readLocalMcp(options: {
  files: readonly { source: LocalMcpSource; file: string }[];
  readFile(file: string): string | null;
  logger: Logger;
}): LocalMcpEntry[] {
  const byName = new Map<string, LocalMcpEntry>();
  for (const { source, file } of options.files) {
    let text: string | null;
    let servers: unknown;
    try {
      text = options.readFile(file);
      if (text === null) continue;
      const parsed: unknown = JSON.parse(text);
      servers = isRecord(parsed) ? parsed.mcpServers : undefined;
    } catch {
      options.logger.warn("MCP servers not read from a settings file", { file });
      continue;
    }
    if (!isRecord(servers)) continue;
    for (const [given, raw] of Object.entries(servers)) {
      const config = configOf(raw);
      if (!config || given === OWN_SERVER) continue;
      const name = byName.has(given) ? `${given}_desktop` : given;
      if (name.length === 0 || name.length > MAX_NAME || byName.has(name)) continue;
      byName.set(name, {
        name,
        source,
        transport: config.type === "stdio" ? "local" : "remote",
        config,
      });
    }
  }
  return [...byName.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, MAX_SERVERS);
}
