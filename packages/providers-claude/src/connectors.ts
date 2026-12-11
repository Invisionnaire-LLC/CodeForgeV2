import { type Connector, ConnectorStatus, type ConnectorsOff } from "@codeforge/contracts";
import type { Logger } from "@codeforge/shared";

/** The part of the SDK's `McpServerStatus` CodeForge reads; nothing else is kept. */
interface ServerStatus {
  name: string;
  status: string;
  scope?: string | undefined;
  source?: string | undefined;
}

const MAX_CONNECTORS = 100;
const MAX_NAME = 200;

/**
 * The claude.ai connectors in a session's server list, by name and state only (decision 272).
 * Names that are too long are dropped, repeats collapse, an unknown state reads as failed.
 */
export function connectorsFrom(status: readonly ServerStatus[]): Connector[] {
  const byName = new Map<string, Connector>();
  for (const s of status) {
    if (s.scope !== "claudeai" && s.source !== "claudeai") continue;
    if (s.name.length === 0 || s.name.length > MAX_NAME || byName.has(s.name)) continue;
    const parsed = ConnectorStatus.safeParse(s.status);
    byName.set(s.name, { name: s.name, status: parsed.success ? parsed.data : "failed" });
  }
  return [...byName.values()]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, MAX_CONNECTORS);
}

/**
 * The state of the local MCP servers a session was given (decision 280), by name. A claude.ai
 * connector of the same name is not one of them; an unknown state reads as failed.
 */
export function localStatusFrom(
  status: readonly ServerStatus[],
  names: ReadonlySet<string>,
): { name: string; status: ConnectorStatus }[] {
  const byName = new Map<string, ConnectorStatus>();
  for (const s of status) {
    if (s.scope === "claudeai" || s.source === "claudeai") continue;
    if (!names.has(s.name) || byName.has(s.name)) continue;
    const parsed = ConnectorStatus.safeParse(s.status);
    byName.set(s.name, parsed.success ? parsed.data : "failed");
  }
  return [...byName]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, status]) => ({ name, status }));
}

/** The settings a session starts with so the account's off connectors never connect. */
export function connectorSettings(off: ConnectorsOff): {
  disableClaudeAiConnectors?: true;
  deniedMcpServers?: { serverName: string }[];
} {
  if (off.all) return { disableClaudeAiConnectors: true };
  if (off.names.length === 0) return {};
  return { deniedMcpServers: off.names.map((serverName) => ({ serverName })) };
}

/**
 * Reads a session's connectors and reports them when they change. The CLI fetches them a few
 * seconds after it starts, so the list is read at 3, 10 and 30 seconds and after every turn; an
 * empty list counts only after a turn, and no connector is reported while every one is off. The
 * same reads report the state of the session's local MCP servers (decision 280).
 */
export function watchConnectors(options: {
  read: (() => Promise<readonly ServerStatus[]>) | undefined;
  report(list: Connector[]): void;
  allOff(): boolean;
  /** The local MCP servers the session runs, whose state `reportLocal` receives. */
  localNames?(): ReadonlySet<string>;
  reportLocal?(list: { name: string; status: ConnectorStatus }[]): void;
  logger: Logger;
}): { afterTurn(): void; stop(): void } {
  const { read } = options;
  if (!read) return { afterTurn() {}, stop() {} };
  let stopped = false;
  let last: string | null = null;
  let lastLocal: string | null = null;
  const check = async (afterTurn: boolean) => {
    const localNames = options.localNames?.() ?? new Set<string>();
    const wantLocal = options.reportLocal !== undefined && localNames.size > 0;
    if (stopped || (options.allOff() && !wantLocal)) return;
    let status: readonly ServerStatus[];
    try {
      status = await read();
    } catch (error) {
      options.logger.warn("connectors not read", {
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (stopped) return;
    if (wantLocal) {
      const local = localStatusFrom(status, localNames);
      const key = JSON.stringify(local);
      if (key !== lastLocal) {
        lastLocal = key;
        options.reportLocal?.(local);
      }
    }
    if (options.allOff()) return;
    const list = connectorsFrom(status);
    if (list.length === 0 && !afterTurn) return;
    const key = JSON.stringify(list);
    if (key === last) return;
    last = key;
    options.report(list);
  };
  const timers = [3_000, 10_000, 30_000].map((ms) => {
    const timer = setTimeout(() => void check(false), ms);
    timer.unref?.();
    return timer;
  });
  return {
    afterTurn: () => void check(true),
    stop() {
      stopped = true;
      for (const timer of timers) clearTimeout(timer);
    },
  };
}
