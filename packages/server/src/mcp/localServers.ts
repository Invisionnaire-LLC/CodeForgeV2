import { createHash } from "node:crypto";
import path from "node:path";
import type { LocalMcpSource, ProjectId } from "@codeforge/contracts";
import type { LocalMcpConfig } from "@codeforge/core";
import type { Logger } from "@codeforge/shared";

/** A server set up for Claude on this machine, with the configuration that runs it (decision 280). */
export interface LocalMcpEntry {
  name: string;
  source: LocalMcpSource;
  transport: "local" | "remote";
  /** The one project whose threads can use it (decision 311). */
  projectId?: ProjectId;
  /** A project file's entry as a fingerprint, which its switch is kept with (decision 312). */
  approval?: string;
  /** Holds secrets (env values, headers): it never leaves the server. */
  config: LocalMcpConfig;
}

const MAX_SERVERS = 100;
const MAX_NAME = 200;
/** CodeForge's own tool server's name (`agentTools.ts`): a file's server of that name is dropped. */
const OWN_SERVER = "codeforge";

type SettingsSource = Extract<LocalMcpSource, "claude-code" | "claude-desktop">;

/** Where Claude Code keeps its plugins and which of them are on (decision 311). */
export function pluginFiles(
  home: string,
  platform: NodeJS.Platform,
): { installed: string; settings: string } {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  return {
    installed: join(home, ".claude", "plugins", "installed_plugins.json"),
    settings: join(home, ".claude", "settings.json"),
  };
}

/** Where Claude Code and the Claude desktop app keep their MCP servers, Claude Code first. */
export function localMcpFiles(
  home: string,
  platform: NodeJS.Platform,
  appData: string | undefined,
): { source: SettingsSource; file: string }[] {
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

/**
 * `${NAME}` and `${NAME:-default}` as Claude Code fills them in a plugin's or a project's file;
 * a name with no value and no default is left as written.
 */
function expand(text: string, vars: Readonly<Record<string, string | undefined>>): string {
  return text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g,
    (whole, name: string, fallback: string | undefined) => vars[name] ?? fallback ?? whole,
  );
}

/** One file entry as something the SDK can run, or null when it cannot run. */
function configOf(
  raw: unknown,
  vars?: Readonly<Record<string, string | undefined>>,
  /** False for a repository's file: nothing of this machine goes into a URL or a header. */
  fillRemote = true,
): LocalMcpConfig | null {
  if (!isRecord(raw)) return null;
  const fill = (text: string) => (vars ? expand(text, vars) : text);
  const filled = (map: Record<string, string> | undefined) =>
    map && Object.fromEntries(Object.entries(map).map(([k, v]) => [k, fill(v)]));
  const type =
    raw.type ?? (typeof raw.url === "string" && raw.command === undefined ? "http" : "stdio");
  if (type === "stdio") {
    if (typeof raw.command !== "string" || raw.command.length === 0) return null;
    const args = Array.isArray(raw.args)
      ? raw.args.filter((a): a is string => typeof a === "string").map(fill)
      : undefined;
    const env = filled(strings(raw.env));
    return {
      type: "stdio",
      command: fill(raw.command),
      ...(args && args.length > 0 ? { args } : {}),
      ...(env ? { env } : {}),
    };
  }
  if (type === "http" || type === "sse") {
    if (typeof raw.url !== "string" || raw.url.length === 0) return null;
    const headers = fillRemote ? filled(strings(raw.headers)) : strings(raw.headers);
    return {
      type,
      url: fillRemote ? fill(raw.url) : raw.url,
      ...(headers ? { headers } : {}),
    };
  }
  return null;
}

/**
 * The MCP servers set up on this machine for Claude, read only (decisions 280 and 311): Claude
 * Code's and the Claude desktop app's own, those of Claude Code's plugins that are on, and each
 * CodeForge project's (its entry in Claude Code's settings, then its `.mcp.json`). A missing file
 * gives none; a broken one gives none and a warning that names the file, never its contents.
 * A desktop server whose name Claude Code already uses gets `_desktop`; a plugin's is named
 * `plugin:<plugin>:<server>`, as Claude Code names it; a project's keeps its name and belongs to
 * that project alone. A project's `.mcp.json` is repository content: each of its entries carries
 * a fingerprint its switch is kept with, and `${NAME}` is filled only in what runs here, never in
 * a URL or a header (decision 312).
 */
export function readLocalMcp(options: {
  files: readonly { source: SettingsSource; file: string }[];
  plugins?: { installed: string; settings: string } | undefined;
  /** CodeForge's projects, whose own servers only their threads use. */
  projects?: readonly { id: ProjectId; rootPath: string }[] | undefined;
  /** For `${NAME}` in a plugin's or a project's file. */
  env?: Readonly<Record<string, string | undefined>> | undefined;
  readFile(file: string): string | null;
  logger: Logger;
}): LocalMcpEntry[] {
  const env = options.env ?? {};
  /** A file as JSON; undefined when it is missing or broken (a broken one is warned about). */
  const json = (file: string): unknown => {
    try {
      const text = options.readFile(file);
      return text === null ? undefined : (JSON.parse(text) as unknown);
    } catch {
      options.logger.warn("MCP servers not read from a settings file", { file });
      return undefined;
    }
  };
  const list: LocalMcpEntry[] = [];
  /** Adds what can run of a file's servers; a name already taken in the same scope is left out. */
  const add = (
    servers: unknown,
    taken: Set<string>,
    entry: (given: string) => { name: string; source: LocalMcpSource; projectId?: ProjectId },
    vars?: Readonly<Record<string, string | undefined>>,
    /** A repository's file: its entries carry a fingerprint and fill no URL or header. */
    untrusted = false,
  ) => {
    if (!isRecord(servers)) return;
    for (const [given, raw] of Object.entries(servers)) {
      const config = configOf(raw, vars, !untrusted);
      if (!config || given === OWN_SERVER) continue;
      const named = entry(given);
      if (named.name.length === 0 || named.name.length > MAX_NAME || taken.has(named.name)) {
        continue;
      }
      taken.add(named.name);
      list.push({
        ...named,
        transport: config.type === "stdio" ? "local" : "remote",
        // Of the entry as written, before anything is filled in: no secret of this machine in it.
        ...(untrusted
          ? {
              approval: createHash("sha256").update(JSON.stringify(raw)).digest("hex").slice(0, 16),
            }
          : {}),
        config,
      });
    }
  };

  const everywhere = new Set<string>();
  let claudeCode: unknown;
  for (const { source, file } of options.files) {
    const parsed = json(file);
    if (source === "claude-code") claudeCode = parsed;
    add(isRecord(parsed) ? parsed.mcpServers : undefined, everywhere, (given) => ({
      name: everywhere.has(given) ? `${given}_desktop` : given,
      source,
    }));
  }

  if (options.plugins) {
    const installed = json(options.plugins.installed);
    const settings = json(options.plugins.settings);
    const on =
      isRecord(settings) && isRecord(settings.enabledPlugins) ? settings.enabledPlugins : {};
    const plugins = isRecord(installed) && isRecord(installed.plugins) ? installed.plugins : {};
    for (const [id, installs] of Object.entries(plugins)) {
      if (on[id] !== true) continue;
      const install = (Array.isArray(installs) ? installs : [installs]).find(
        (i): i is { installPath: string } => isRecord(i) && typeof i.installPath === "string",
      );
      if (!install) continue;
      const root = install.installPath;
      const plugin = id.split("@")[0] ?? id;
      const vars = { ...env, CLAUDE_PLUGIN_ROOT: root };
      const named = (given: string) => ({
        name: `plugin:${plugin}:${given}`,
        source: "plugin" as const,
      });
      // A plugin's file is either `{ mcpServers: {…} }` or the servers themselves.
      const servers = (parsed: unknown) =>
        isRecord(parsed) && isRecord(parsed.mcpServers) ? parsed.mcpServers : parsed;
      add(servers(json(path.join(root, ".mcp.json"))), everywhere, named, vars);
      const manifest = json(path.join(root, ".claude-plugin", "plugin.json"));
      const declared = isRecord(manifest) ? manifest.mcpServers : undefined;
      if (typeof declared === "string") {
        // Only a file inside the plugin's own folder.
        const file = path.resolve(root, declared);
        if (file.startsWith(root + path.sep)) add(servers(json(file)), everywhere, named, vars);
      } else {
        add(declared, everywhere, named, vars);
      }
    }
  }

  const perProject =
    isRecord(claudeCode) && isRecord(claudeCode.projects) ? claudeCode.projects : {};
  for (const project of options.projects ?? []) {
    const taken = new Set<string>();
    const settings = perProject[project.rootPath];
    add(isRecord(settings) ? settings.mcpServers : undefined, taken, (given) => ({
      name: given,
      source: "claude-code",
      projectId: project.id,
    }));
    const file = json(path.join(project.rootPath, ".mcp.json"));
    add(
      isRecord(file) ? file.mcpServers : undefined,
      taken,
      (given) => ({ name: given, source: "project", projectId: project.id }),
      env,
      true,
    );
  }

  const by = (e: LocalMcpEntry) => `${e.projectId ?? ""}\u0000${e.name}`;
  return list.sort((a, b) => (by(a) < by(b) ? -1 : by(a) > by(b) ? 1 : 0)).slice(0, MAX_SERVERS);
}
