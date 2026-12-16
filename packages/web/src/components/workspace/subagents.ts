import type { ItemView, ModelCatalog } from "@codeforge/contracts";

/**
 * `left`: a background one its turn ended without, still at work. `ended`: one of those that ended
 * while CodeForge was not running, so how is not known.
 */
type SubagentState = "running" | "done" | "failed" | "stopped" | "left" | "ended";

/** What a subagent does now, or did in one step: a catalog key's end, and what it did it to. */
export interface SubagentStep {
  id: string;
  doing:
    | "starting"
    | "thinking"
    | "writing"
    | "running"
    | "reading"
    | "searching"
    | "editing"
    | "waiting"
    | "using";
  on: string;
  failed: boolean;
}

export interface Subagent {
  id: string;
  label: string;
  type: string;
  model: string;
  state: SubagentState;
  startedAt: number;
  endedAt: number | null;
  /** Null until it reported any, and for one from before they were kept (decision 333). */
  tokens: { input: number; cached: number; output: number } | null;
  toolUses: number;
  /** How full its context is, in percent; null until both its size and its use are known. */
  contextPct: number | null;
  now: SubagentStep | null;
  /** Its own steps, oldest first. */
  steps: SubagentStep[];
  prompt: string;
  result: string;
  error: string;
}

type Payload = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

const SEARCHES = new Set(["Grep", "Glob", "LS"]);

function step(item: ItemView): SubagentStep {
  const p = item.payload as Payload;
  const of = (doing: SubagentStep["doing"], on = ""): SubagentStep => ({
    id: item.id,
    doing,
    on,
    failed: item.status === "failed",
  });
  switch (item.kind) {
    case "command":
      return of("running", str(p.command));
    case "file-change": {
      const first = Array.isArray(p.changes) ? (p.changes[0] as Payload | undefined) : undefined;
      return of("editing", str(first?.path));
    }
    case "web-search":
      return of("searching", str(p.query));
    case "web-fetch":
      return of("reading", str(p.url));
    case "subagent":
      return of("waiting", str(p.label));
    case "tool-call": {
      const name = str(p.name);
      if (name === "Read") return of("reading", str(p.summary));
      if (SEARCHES.has(name)) return of("searching", str(p.summary));
      return of("using", name);
    }
    case "assistant-text":
      return of("writing");
    default:
      return of("thinking");
  }
}

/**
 * The thread's subagents (decision 333): those at work first, in the order they started, then the
 * rest, the latest to end on top.
 */
export function subagents(items: readonly ItemView[]): Subagent[] {
  const children = new Map<string, ItemView[]>();
  for (const item of items) {
    if (!item.parentItemId) continue;
    const list = children.get(item.parentItemId) ?? [];
    list.push(item);
    children.set(item.parentItemId, list);
  }
  const all = items
    .filter((item) => item.kind === "subagent" && (item.payload as Payload).cleared !== true)
    .map((item): Subagent => {
      const p = item.payload as Payload;
      const work = (children.get(item.id) ?? []).sort((a, b) => a.sequence - b.sequence);
      const state =
        item.status !== "stopped"
          ? item.status
          : p.leftRunning === true
            ? "left"
            : p.endUnseen === true
              ? "ended"
              : "stopped";
      const busy = work.filter((child) => child.status === "running").at(-1);
      const input = num(p.inputTokens);
      const output = num(p.outputTokens);
      return {
        id: item.id,
        label: str(p.label),
        type: str(p.agentType),
        model: str(p.model),
        state,
        startedAt: item.startedAt,
        endedAt: item.endedAt,
        tokens: input > 0 || output > 0 ? { input, cached: num(p.cachedTokens), output } : null,
        toolUses: num(p.toolUses),
        contextPct:
          num(p.contextWindow) > 0 && num(p.contextUsed) > 0
            ? Math.min(100, (num(p.contextUsed) / num(p.contextWindow)) * 100)
            : null,
        now:
          state !== "running"
            ? null
            : busy
              ? step(busy)
              : // Between two steps the model is at work; before the first, it is only starting.
                {
                  id: item.id,
                  doing: work.length > 0 ? "thinking" : "starting",
                  on: "",
                  failed: false,
                },
        steps: work
          .filter((child) => child.kind !== "assistant-text" && child.kind !== "reasoning-summary")
          .map(step),
        prompt: str(p.prompt),
        result: str(p.result),
        error: str(p.error),
      };
    });
  const running = all
    .filter((a) => a.state === "running")
    .sort((a, b) => a.startedAt - b.startedAt);
  const rest = all
    .filter((a) => a.state !== "running")
    .sort((a, b) => (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt));
  return [...running, ...rest];
}

/** One that ended can be taken off the list (decision 358). */
export const isOver = (agent: Subagent) => agent.state !== "running" && agent.state !== "left";

/** What all of them spent together. */
export function subagentTotals(agents: readonly Subagent[]) {
  const total = { input: 0, cached: 0, output: 0 };
  for (const { tokens } of agents) {
    if (!tokens) continue;
    total.input += tokens.input;
    total.cached += tokens.cached;
    total.output += tokens.output;
  }
  return total;
}

/** A model's name: the account's own for it, else its id made readable ("Haiku 4.5"). */
export function modelName(id: string, catalog: ModelCatalog | null | undefined): string {
  const known = catalog?.models.find((model) => model.id === id);
  if (known) return known.label;
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{6,})?$/.exec(id);
  if (!claude?.[1]) return id;
  const version = [claude[2], claude[3]].filter(Boolean).join(".");
  return `${claude[1].charAt(0).toUpperCase()}${claude[1].slice(1)} ${version}`;
}
