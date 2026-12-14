import {
  type InstanceView,
  type ItemStatus,
  type ItemView,
  type LocalMcpServer,
  MCP_HOURS,
  type McpUsage,
} from "@codeforge/contracts";
import { connectorRows } from "../settings/connectors.ts";
import { localMcpRows } from "../settings/localMcp.ts";

export type McpState = "connected" | "needs-auth" | "pending" | "failed" | "off";

export interface McpCall {
  id: string;
  tool: string;
  status: ItemStatus;
  startedAt: number;
  endedAt: number | null;
}

export interface McpServer {
  /** The server's name as it appears in tool names, which calls are matched by. */
  key: string;
  /** Its name as the account's switch knows it: a connector's or a local server's own name. */
  name: string;
  label: string;
  /**
   * CodeForge's own tools, an account's claude.ai connector, a server set up on this machine
   * (decision 280; off until turned on for the account), or a server only its calls show.
   */
  source: "codeforge" | "claudeai" | "local" | "agent";
  state: McpState;
  /** Its own switch; a connector's stays on while all connectors are off together. */
  on: boolean;
  /**
   * Where a local server comes from and whether it runs here or is remote; its plugin, and its
   * project when it belongs to one (decision 311).
   */
  origin?: Pick<LocalMcpServer, "source" | "transport" | "projectId" | "approval"> & {
    plugin?: string;
  };
  /** The thread's calls to it, oldest first. */
  calls: McpCall[];
  /** The newest call still running: the server is in use. */
  running: McpCall | null;
  failed: number;
}

/** CodeForge's own tool server, as agents see it (`server/src/agentTools.ts`). */
const CODEFORGE = "codeforge";

/**
 * The server and tool of an MCP call, by the tool's name as the provider gives it: Claude's
 * `mcp__server__tool`, Codex's `server: tool`. Anything else is not an MCP call. The Codex form
 * counts only on a Codex account: an ACP agent's tool titles look like it ("Fetch: https://…").
 */
export function mcpCallName(name: string, codex: boolean): { server: string; tool: string } | null {
  const claude = /^mcp__(.+?)__(.+)$/.exec(name);
  if (claude?.[1] && claude[2]) return { server: claude[1], tool: claude[2] };
  if (!codex) return null;
  const codexForm = /^([\w.-]+): (\S.*)$/.exec(name);
  if (codexForm?.[1] && codexForm[2]) return { server: codexForm[1], tool: codexForm[2] };
  return null;
}

/** A server's name as it shows in tool names: Claude turns what is not a letter, digit, `_` or `-` into `_`. */
function serverKey(name: string): string {
  return name.replace(/[^\w-]/g, "_");
}

/**
 * The MCP servers a thread can reach and what its agent asked of them (decision 275): CodeForge's
 * own first, then the account's claude.ai connectors, the servers set up on this machine and any
 * server only seen in the thread's calls by name, with those turned off last. The order holds while calls come and go.
 */
export function mcpServers(
  instance:
    | (Pick<InstanceView, "kind" | "connectors" | "connectorsOff"> &
        Partial<Pick<InstanceView, "localMcp" | "localMcpOn">>)
    | undefined,
  items: readonly ItemView[],
  /** The thread's project: another project's own servers are left out (decision 311). */
  projectId?: string | null,
): McpServer[] {
  const servers = new Map<string, McpServer>();
  const add = (
    key: string,
    server: Pick<McpServer, "name" | "label" | "source" | "state" | "on" | "origin">,
  ) => {
    servers.set(key, { key, ...server, calls: [], running: null, failed: 0 });
  };
  add(CODEFORGE, {
    name: CODEFORGE,
    label: CODEFORGE,
    source: "codeforge",
    state: "connected",
    on: true,
  });
  for (const row of instance ? connectorRows(instance) : []) {
    const key = serverKey(row.name);
    if (!servers.has(key)) add(key, { ...row, source: "claudeai" });
  }
  const local = instance
    ? localMcpRows({ localMcp: instance.localMcp ?? [], localMcpOn: instance.localMcpOn ?? [] })
    : [];
  // The project's own first: one wins a name it shares with a server every thread can use.
  const mine = local.filter((row) => row.projectId && row.projectId === projectId);
  for (const row of [...mine, ...local.filter((row) => !row.projectId)]) {
    const key = serverKey(row.name);
    if (servers.has(key)) continue;
    add(key, {
      name: row.name,
      label: row.label,
      source: "local",
      state: row.state,
      on: row.on,
      origin: {
        source: row.source,
        transport: row.transport,
        ...(row.plugin ? { plugin: row.plugin } : {}),
        ...(row.projectId ? { projectId: row.projectId } : {}),
        ...(row.approval ? { approval: row.approval } : {}),
      },
    });
  }
  const calls = items
    .filter((item) => item.kind === "tool-call")
    .sort((a, b) => a.sequence - b.sequence);
  for (const item of calls) {
    const name = mcpCallName(
      typeof item.payload.name === "string" ? item.payload.name : "",
      instance?.kind === "codex",
    );
    if (!name) continue;
    const key = serverKey(name.server);
    if (!servers.has(key)) {
      add(key, {
        name: name.server,
        label: name.server,
        source: "agent",
        state: "connected",
        on: true,
      });
    }
    const server = servers.get(key);
    if (!server) continue;
    const call: McpCall = {
      id: item.id,
      tool: name.tool,
      status: item.status,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
    };
    server.calls.push(call);
    if (call.status === "running") server.running = call;
    if (call.status === "failed") server.failed += 1;
  }
  const [codeforge, ...rest] = [...servers.values()];
  rest.sort(
    (a, b) =>
      Number(a.state === "off") - Number(b.state === "off") || a.label.localeCompare(b.label),
  );
  return codeforge ? [codeforge, ...rest] : rest;
}

/** The module's sections, in this order; one with no server is left out. */
const GROUPS = ["codeforge", "claudeai", "local", "agent"] as const;

/**
 * The servers by where they come from (decision 310), each section's most called first by the
 * counts its rows show (decision 320); a server turned off counts none, and a tie keeps the list's
 * own order.
 */
export function mcpGroups(
  servers: readonly McpServer[],
  use: (server: McpServer) => McpUse | undefined = () => undefined,
): { source: McpServer["source"]; servers: McpServer[] }[] {
  const calls = (server: McpServer) => (server.state === "off" ? 0 : (use(server)?.count ?? 0));
  return GROUPS.map((source) => ({
    source,
    servers: servers
      .filter((server) => server.source === source)
      .sort((a, b) => calls(b) - calls(a)),
  })).filter((group) => group.servers.length > 0);
}

/** How long a row stays lit after its call ends, so a call too quick to see still shows (decision 277). */
export const AFTERGLOW_MS = 5_000;

/** A server whose last call ended within the afterglow, with none running now. */
export function justUsed(server: Pick<McpServer, "running" | "calls">, now: number): boolean {
  if (server.running) return false;
  const ended = server.calls.at(-1)?.endedAt;
  return typeof ended === "number" && now >= ended && now - ended < AFTERGLOW_MS;
}

/** How many servers are in each state, and how many are in use, for the module's top line. */
export function mcpSummary(servers: readonly McpServer[]): Record<McpState | "busy", number> {
  const counts = { connected: 0, "needs-auth": 0, pending: 0, failed: 0, off: 0, busy: 0 };
  for (const server of servers) {
    counts[server.state] += 1;
    if (server.running) counts.busy += 1;
  }
  return counts;
}

/** A server's calls by tool, most used first, when it was last called and its last day. */
export interface McpUse {
  count: number;
  failed: number;
  /** When its latest call started, epoch ms; null when none is known. */
  last: number | null;
  /** Its calls in each of the last `MCP_HOURS` hours, oldest first (decision 326). */
  hours: number[];
  tools: { tool: string; count: number; failed: number }[];
}

interface UseEntry {
  tool: string;
  count: number;
  failed: number;
  last: number | null;
  hours: readonly number[];
}

function tallyOf(entries: Iterable<UseEntry>): McpUse {
  const tools = new Map<string, { tool: string; count: number; failed: number }>();
  let count = 0;
  let failed = 0;
  let last: number | null = null;
  const hours = new Array<number>(MCP_HOURS).fill(0);
  for (const entry of entries) {
    const tool = tools.get(entry.tool) ?? { tool: entry.tool, count: 0, failed: 0 };
    tool.count += entry.count;
    tool.failed += entry.failed;
    tools.set(entry.tool, tool);
    count += entry.count;
    failed += entry.failed;
    if (entry.last !== null) last = Math.max(last ?? entry.last, entry.last);
    entry.hours.forEach((n, i) => {
      hours[i] = (hours[i] ?? 0) + n;
    });
  }
  const sorted = [...tools.values()].sort(
    (a, b) => b.count - a.count || a.tool.localeCompare(b.tool),
  );
  return { count, failed, last, hours, tools: sorted };
}

/** The hours a call started at as the server counts them: one in its hour of the last day. */
function hourOf(startedAt: number, now: number): number[] {
  const hours = new Array<number>(MCP_HOURS).fill(0);
  const since = now - MCP_HOURS * 3600_000;
  if (startedAt >= since)
    hours[Math.min(Math.floor((startedAt - since) / 3600_000), MCP_HOURS - 1)] = 1;
  return hours;
}

/**
 * The project's MCP calls by server key, each by tool (decision 276), from the counts the server
 * sends per tool name.
 */
export function mcpProjectUse(calls: McpUsage["calls"]): Map<string, McpUse> {
  const byServer = new Map<string, UseEntry[]>();
  for (const call of calls) {
    const name = mcpCallName(call.name, call.codex);
    if (!name) continue;
    const key = serverKey(name.server);
    const list = byServer.get(key) ?? [];
    list.push({
      tool: name.tool,
      count: call.count,
      failed: call.failed,
      last: call.last,
      hours: call.hours,
    });
    byServer.set(key, list);
  }
  return new Map([...byServer].map(([key, list]) => [key, tallyOf(list)]));
}

/** The same, from one thread's calls: what a row shows until the project's counts arrive. */
export function mcpThreadUse(calls: readonly McpCall[], now: number): McpUse {
  return tallyOf(
    calls.map((call) => ({
      tool: call.tool,
      count: 1,
      failed: call.status === "failed" ? 1 : 0,
      last: call.startedAt,
      hours: hourOf(call.startedAt, now),
    })),
  );
}

/** A row's counts: the project's once they have arrived, else this thread's own. */
export function mcpRowUse(
  server: Pick<McpServer, "key" | "calls">,
  project: Map<string, McpUse> | null,
  now: number,
): McpUse | undefined {
  const counted = project?.get(server.key);
  if (counted) return counted;
  return server.calls.length > 0 ? mcpThreadUse(server.calls, now) : undefined;
}
