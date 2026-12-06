import type { FixtureEntry } from "./adapter.ts";

export interface MachineFacts {
  cwd: string;
  home: string;
  /** The OS user name; streamed JSON can split a path across chunks, so it is replaced alone too. */
  username: string;
}

/** Init fields that describe this machine's setup (installed skills, plugins, sockets, paths). */
const MACHINE_INIT_FIELDS = [
  "tools",
  "mcp_servers",
  "slash_commands",
  "terminal_slash_commands",
  "skills",
  "plugins",
  "agents",
  "memory_paths",
  "messaging_socket_path",
  "powershell_path",
] as const;

function escapeForJson(value: string): string {
  return JSON.stringify(value).slice(1, -1);
}

/**
 * Makes a recorded entry safe to commit: no folders, user name or installed-tool inventory from
 * the recording machine. Fixtures then replay identically anywhere.
 */
export function sanitizeFixtureEntry(entry: FixtureEntry, facts: MachineFacts): FixtureEntry {
  let value: FixtureEntry = entry;
  if (value.t === "msg") {
    const m = value.m as Record<string, unknown>;
    if (m.type === "system" && m.subtype === "init") {
      const cleaned: Record<string, unknown> = { ...m };
      for (const field of MACHINE_INIT_FIELDS) delete cleaned[field];
      value = { t: "msg", m: cleaned };
    }
    // Commands come from the user's installed skills and connectors.
    if (m.type === "system" && m.subtype === "commands_changed") {
      value = { t: "msg", m: { ...m, commands: [] } };
    }
    // Account usage and plan details: keep only what the adapter reads.
    if (
      m.type === "rate_limit_event" &&
      typeof m.rate_limit_info === "object" &&
      m.rate_limit_info
    ) {
      const info = m.rate_limit_info as Record<string, unknown>;
      value = {
        t: "msg",
        m: {
          ...m,
          rate_limit_info: {
            status: info.status,
            resetsAt: info.resetsAt,
            rateLimitType: info.rateLimitType,
            utilization: info.utilization,
          },
        },
      };
    }
  }
  let text = JSON.stringify(value);
  const replacements: [string, string][] = [];
  for (const [path, to] of [
    [facts.cwd, "/workspace"],
    [facts.home, "~"],
  ] as const) {
    replacements.push([path, to], [path.replace(/\\/g, "/"), to]);
    // Paths embedded in strings that are themselves JSON (tool input fragments) are escaped twice.
    replacements.push([escapeForJson(path), to]);
  }
  for (const [from, to] of replacements) {
    if (from) text = text.split(escapeForJson(from)).join(to);
  }
  if (facts.username.length >= 3) {
    text = text.replace(
      new RegExp(facts.username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"),
      "user",
    );
  }
  return JSON.parse(text) as FixtureEntry;
}
