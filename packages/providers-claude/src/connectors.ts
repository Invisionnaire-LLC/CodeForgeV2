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
 * empty list counts only after a turn, and nothing is read while every connector is off.
 */
export function watchConnectors(options: {
  read: (() => Promise<readonly ServerStatus[]>) | undefined;
  report(list: Connector[]): void;
  allOff(): boolean;
  logger: Logger;
}): { afterTurn(): void; stop(): void } {
  const { read } = options;
  if (!read) return { afterTurn() {}, stop() {} };
  let stopped = false;
  let last: string | null = null;
  const check = async (afterTurn: boolean) => {
    if (stopped || options.allOff()) return;
    let list: Connector[];
    try {
      list = connectorsFrom(await read());
    } catch (error) {
      options.logger.warn("connectors not read", {
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (stopped || (list.length === 0 && !afterTurn)) return;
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
