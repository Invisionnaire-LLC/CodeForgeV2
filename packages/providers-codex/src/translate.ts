import type {
  ErrorCode,
  ItemKind,
  ItemStatus,
  KeptImage,
  RuntimeMode,
  UsageLimit,
} from "@codeforge/contracts";
import type { AdapterEvent, KeepImage, TurnFailure, TurnRef } from "@codeforge/core";

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * What the adapter answers on its own when full access was chosen while a turn runs under a
 * stricter mode (decision 221): Codex takes a policy only with a turn, so until the next one the
 * adapter grants what Codex still asks approval for. Null means the user is asked: always for a
 * question or a tool server's request, which are not approvals, and whenever the turn already
 * runs in the thread's mode, which Codex enforces itself.
 */
export function unaskedAnswer(
  mode: RuntimeMode,
  enforced: RuntimeMode,
  method: string,
  params: Json,
): Json | null {
  if (mode !== "full-access" || enforced === "full-access") return null;
  switch (method) {
    case "item/commandExecution/requestApproval":
    case "item/fileChange/requestApproval":
      return { decision: "accept" };
    case "item/permissions/requestApproval": {
      const requested = isObject(params.permissions) ? params.permissions : {};
      return {
        permissions: Object.fromEntries(Object.entries(requested).filter(([, v]) => v !== null)),
        scope: "turn",
      };
    }
    default:
      return null;
  }
}

/** Command output kept per item: head and tail, cut on code-point boundaries (05 rule 19). */
export function capOutput(text: string, max = 32_000): string {
  if (text.length <= max) return text;
  const half = Math.floor(max / 2);
  const head = Array.from(text.slice(0, half + 1))
    .slice(0, -1)
    .join("");
  const tail = Array.from(text.slice(-half - 1))
    .slice(1)
    .join("");
  return `${head}\n… ${text.length - head.length - tail.length} characters omitted …\n${tail}`;
}

/** Codex's own failure classification onto CodeForge's codes (05 rule 10). */
export function classifyError(
  error: unknown,
  resetAt: number | null,
  fallback = "The agent reported an error.",
): TurnFailure {
  const e = isObject(error) ? error : {};
  const message = str(e.message) || fallback;
  const info = e.codexErrorInfo;
  const key = typeof info === "string" ? info : isObject(info) ? (Object.keys(info)[0] ?? "") : "";
  const usage = [
    "usageLimitExceeded",
    "rateLimitExceeded",
    "sessionBudgetExceeded",
    "apiKeySpendLimitExceeded",
    "projectSpendLimitExceeded",
    "organizationSpendLimitExceeded",
  ];
  let code: ErrorCode = "provider_error";
  if (usage.includes(key)) code = "usage_limit";
  else if (key === "unauthorized") code = "auth_required";
  return {
    code,
    message,
    ...(code === "usage_limit" && resetAt !== null ? { resetAt } : {}),
  };
}

interface OpenItem {
  kind: ItemKind;
  output: string;
}

const STATUS: Record<string, ItemStatus> = {
  inProgress: "running",
  completed: "done",
  failed: "failed",
  declined: "failed",
};

function fileChanges(item: Json) {
  const changes = Array.isArray(item.changes) ? item.changes.filter(isObject) : [];
  return changes.map((c) => {
    const kind = isObject(c.kind) ? str(c.kind.type) : "";
    return {
      path: str(c.path),
      kind: kind === "add" ? "written" : kind === "delete" ? "deleted" : "modified",
      preview: capOutput(str(c.diff), 8000),
    };
  });
}

/** The item kind and payload a Codex thread item becomes; null for items CodeForge does not show. */
function describe(item: Json): { kind: ItemKind; payload: Json } | null {
  switch (item.type) {
    case "agentMessage":
      return { kind: "assistant-text", payload: { text: str(item.text) } };
    case "reasoning": {
      const summary = Array.isArray(item.summary) ? item.summary.map(str) : [];
      return { kind: "reasoning-summary", payload: { text: summary.join("\n\n") } };
    }
    case "commandExecution":
      return {
        kind: "command",
        payload: {
          command: str(item.command),
          output: capOutput(str(item.aggregatedOutput)),
          ...(typeof item.exitCode === "number" ? { exitCode: item.exitCode } : {}),
        },
      };
    case "fileChange":
      return { kind: "file-change", payload: { changes: fileChanges(item) } };
    case "mcpToolCall":
      return {
        kind: "tool-call",
        payload: { name: `${str(item.server)}: ${str(item.tool)}`, summary: "" },
      };
    case "dynamicToolCall":
      return { kind: "tool-call", payload: { name: str(item.tool), summary: "" } };
    case "webSearch":
      return { kind: "web-search", payload: { query: str(item.query) } };
    case "plan":
      return { kind: "plan", payload: { text: str(item.text) } };
    case "contextCompaction":
      return { kind: "compaction", payload: {} };
    case "imageView":
      return { kind: "tool-call", payload: { name: "View image", summary: str(item.path) } };
    case "imageGeneration":
      return {
        kind: "tool-call",
        payload: {
          name: "Generate image",
          summary: "",
          ...(isObject(item.failure) ? { error: "The image generation limit was reached." } : {}),
        },
      };
    default:
      // userMessage echoes our own input; hook prompts and review markers are not shown.
      return null;
  }
}

interface Tokens {
  input: number;
  cached: number;
  output: number;
}

/**
 * A subagent: a Codex thread of its own, whose notifications come on the same connection. It may
 * be given more work after it finished, which shows as another item, since an ended item is final.
 */
interface Agent {
  label: string;
  prompt: string;
  model: string;
  /** The subagent that started this one; null for the main agent's. */
  parent: string | null;
  /** Its item while it works, else null. */
  nativeRef: string | null;
  /** The turn it was started in, once that ended and it works on (decision 357). */
  late: TurnRef | null;
  runs: number;
  /** Its thread's running totals, and what they were when this run of it began. */
  total: Tokens;
  base: Tokens | null;
  /** What its latest request held, and the most it may hold. */
  context: { contextUsed?: number; contextWindow?: number };
  tools: Set<string>;
  /** The last thing it said: its report once it ends. */
  said: string;
}

const NONE: Tokens = { input: 0, cached: 0, output: 0 };

/** A task or a report of a subagent's: whole in most cases. */
const AGENT_TEXT = 4000;

function tokensOf(value: unknown): Tokens {
  const usage = isObject(value) ? value : {};
  return {
    input: Number(usage.inputTokens ?? 0),
    cached: Number(usage.cachedInputTokens ?? 0),
    output: Number(usage.outputTokens ?? 0),
  };
}

const less = (a: Tokens, b: Tokens): Tokens => ({
  input: Math.max(0, a.input - b.input),
  cached: Math.max(0, a.cached - b.cached),
  output: Math.max(0, a.output - b.output),
});

/** "/root/read_file" is the agent "Read file"; an agent named only by its task takes its first line. */
function agentLabel(path: string, prompt: string): string {
  const name = path.split("/").at(-1)?.replace(/[_-]+/g, " ").trim() ?? "";
  if (name) return name.charAt(0).toUpperCase() + name.slice(1);
  return prompt.trim().split("\n")[0]?.slice(0, 120) ?? "";
}

/** How an agent a collab call names stands, when that ends it. */
const AGENT_END: Record<string, ItemStatus> = {
  completed: "done",
  errored: "failed",
  interrupted: "stopped",
  shutdown: "stopped",
  notFound: "stopped",
};

/** The most images one item shows: a tool may return any number. */
const MOST_IMAGES = 12;

/** Copies of the images a finished item looked at, made or returned (decision 329). */
function imagesOf(item: Json, keep: KeepImage): KeptImage[] {
  const file = (path: string): KeptImage | null => {
    const image = path ? keep({ path }) : null;
    return image ? { image, path } : null;
  };
  const bytes = (base64: string): KeptImage | null => {
    const image = base64 ? keep({ base64 }) : null;
    return image ? { image } : null;
  };
  const each = (list: unknown, read: (entry: Json) => string): KeptImage[] =>
    (Array.isArray(list) ? list.filter(isObject) : [])
      .map(read)
      .filter(Boolean)
      .slice(0, MOST_IMAGES)
      .flatMap((data) => bytes(data) ?? []);
  switch (item.type) {
    case "imageView":
      return [file(str(item.path)) ?? []].flat();
    case "imageGeneration":
      return [file(str(item.savedPath)) ?? bytes(str(item.result)) ?? []].flat();
    case "mcpToolCall":
      return each(isObject(item.result) ? item.result.content : null, (c) =>
        c.type === "image" ? str(c.data) : "",
      );
    case "dynamicToolCall":
      // Only an image that came with the result: a web address is never loaded (decision 237).
      return each(item.contentItems, (c) =>
        c.type === "inputImage"
          ? (/^data:image\/[\w.+-]+;base64,(.+)$/s.exec(str(c.imageUrl))?.[1] ?? "")
          : "",
      );
    default:
      return [];
  }
}

function itemStatus(item: Json, completed: boolean): ItemStatus {
  if (item.type === "imageGeneration" && isObject(item.failure)) return "failed";
  const status = STATUS[str(item.status)];
  if (status) return status;
  return completed ? "done" : "running";
}

export interface CodexTranslator {
  beginTurn(ref: TurnRef): void;
  /** Maps one notification for this session's thread to normalized events. */
  notification(method: string, params: Json): AdapterEvent[];
  /** Maps one notification of another thread: a subagent's work, nested under its item. */
  agentNotification(threadId: string, method: string, params: Json): AdapterEvent[];
  /** A subagent at work in the turn, by its thread; null for a thread that is none. */
  agentAtWork(threadId: string): { label: string } | null;
  /** The diff of a file change, for its approval card; a subagent's by its thread too. */
  fileChangePreview(itemId: string, agentThreadId?: string): string | undefined;
  /** The turn ends without a completion (process exit or a failed turn/start). */
  fail(failure: TurnFailure): AdapterEvent[];
  /** The session is being closed: its subagents still at work after their turn stop with it. */
  endLate(): AdapterEvent[];
  /** Whether subagents work on after their turn ended. */
  readonly backgroundWork: boolean;
  readonly activeTurn: TurnRef | null;
  readonly codexTurnId: string | null;
  setCodexTurnId(id: string): void;
  /** A message was sent into the turn: its echo among the turn's items says Codex has it. */
  expectSteer(messageId: string, text: string): void;
  forgetSteer(messageId: string): void;
}

/**
 * Pure mapping of app-server notifications to adapter events (05). Unknown notifications and
 * item types are skipped: the CLI moves faster than any pinned schema. `keepImage` is the host's:
 * without it, images are named and not shown.
 */
export function createCodexTranslator(keepImage: KeepImage = () => null): CodexTranslator {
  let turn: TurnRef | null = null;
  let codexTurnId: string | null = null;
  let failure: TurnFailure | null = null;
  let resetAt: number | null = null;
  const items = new Map<string, OpenItem>();
  const diffs = new Map<string, string>();
  /** Messages sent into the turn that Codex has not shown yet, with their text. */
  const steers = new Map<string, string>();
  let usageAtStart: { input: number; output: number } | null = null;
  let usageNow: { input: number; output: number } | null = null;

  const agents = new Map<string, Agent>();

  /** The echo of a message steered in, by our id, or by its text from a Codex that drops ids. */
  const steerRead = (ref: TurnRef, item: Json): AdapterEvent[] => {
    const content = Array.isArray(item.content) ? item.content.filter(isObject) : [];
    const said = str(content.find((c) => c.type === "text")?.text);
    const messageId = item.clientId
      ? str(item.clientId)
      : [...steers].find(([, text]) => text === said)?.[0];
    if (!messageId || !steers.delete(messageId)) return [];
    return [{ type: "steer-updated", ...ref, messageId, state: "delivered" }];
  };

  const agentItem = (
    ref: TurnRef,
    agent: Agent,
    status: ItemStatus,
    payload: Json = {},
  ): AdapterEvent[] => {
    if (!agent.nativeRef) return [];
    const spent = less(agent.total, agent.base ?? agent.total);
    return [
      {
        type: "item-updated",
        ...(agent.late ?? ref),
        nativeRef: agent.nativeRef,
        status,
        payload: {
          inputTokens: spent.input,
          cachedTokens: spent.cached,
          outputTokens: spent.output,
          toolUses: agent.tools.size,
          ...agent.context,
          ...payload,
        },
      },
    ];
  };

  const openAgent = (ref: TurnRef, threadId: string, agent: Agent): AdapterEvent[] => {
    if (agent.nativeRef) return [];
    agent.runs += 1;
    agent.nativeRef = `agent:${threadId}:${agent.runs}`;
    agent.base = agent.runs > 1 ? agent.total : null;
    agent.tools.clear();
    agent.said = "";
    const parent = agent.parent ? agents.get(agent.parent)?.nativeRef : null;
    return [
      {
        type: "item-updated",
        ...ref,
        nativeRef: agent.nativeRef,
        kind: "subagent",
        status: "running",
        payload: {
          label: agent.label,
          ...(agent.prompt ? { prompt: agent.prompt.slice(0, AGENT_TEXT) } : {}),
          ...(agent.model ? { model: agent.model } : {}),
        },
        ...(parent ? { parentNativeRef: parent } : {}),
      },
    ];
  };

  const closeAgent = (ref: TurnRef, agent: Agent, status: ItemStatus, message = "") => {
    const said = (message || agent.said).slice(0, AGENT_TEXT);
    const out = agentItem(
      ref,
      agent,
      status,
      said ? (status === "failed" ? { error: said } : { result: said }) : {},
    );
    agent.nativeRef = null;
    agent.late = null;
    return out;
  };

  /** The process is going: what still worked in it ends with it. */
  const endLate = (): AdapterEvent[] =>
    [...agents.values()].flatMap((agent) =>
      agent.late ? closeAgent(agent.late, agent, "stopped") : [],
    );

  /**
   * The items that speak of subagents, or null for any other. Each agent has one row of its own,
   * so a call that waits for, lists or messages agents adds none.
   */
  const agentActivity = (
    ref: TurnRef,
    item: Json,
    completed: boolean,
    parent: string | null,
  ): AdapterEvent[] | null => {
    const start = (threadId: string, path: string) => {
      if (!threadId || agents.has(threadId)) return [];
      const prompt = str(item.prompt);
      const agent: Agent = {
        label: agentLabel(path, prompt),
        prompt,
        model: str(item.model),
        parent,
        nativeRef: null,
        late: null,
        runs: 0,
        total: NONE,
        base: null,
        context: {},
        tools: new Set(),
        said: "",
      };
      agents.set(threadId, agent);
      return openAgent(ref, threadId, agent);
    };
    if (item.type === "subAgentActivity") {
      const threadId = str(item.agentThreadId);
      if (item.kind === "started") return start(threadId, str(item.agentPath));
      const agent = agents.get(threadId);
      if (!agent) return [];
      if (item.kind === "completed") return closeAgent(ref, agent, "done");
      return item.kind === "interrupted" ? closeAgent(ref, agent, "stopped") : [];
    }
    if (item.type !== "collabAgentToolCall") return null;
    const out: AdapterEvent[] = [];
    if (item.tool === "spawnAgent") {
      const spawned = Array.isArray(item.receiverThreadIds) ? item.receiverThreadIds.map(str) : [];
      for (const threadId of spawned) out.push(...start(threadId, ""));
      if (completed && item.status === "failed" && spawned.length === 0) {
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: str(item.id),
          kind: "subagent",
          status: "failed",
          payload: { label: agentLabel("", str(item.prompt)) },
        });
      }
    }
    for (const [threadId, state] of Object.entries(
      isObject(item.agentsStates) ? item.agentsStates : {},
    )) {
      const agent = agents.get(threadId);
      const end = isObject(state) ? AGENT_END[str(state.status)] : undefined;
      if (agent && end && isObject(state))
        out.push(...closeAgent(ref, agent, end, str(state.message)));
    }
    return out;
  };

  const endTurn = (out: AdapterEvent[]) => {
    // One left running goes on in its row; what any other does after the turn belongs to no run.
    for (const agent of agents.values()) if (!agent.late) agent.nativeRef = null;
    turn = null;
    codexTurnId = null;
    failure = null;
    items.clear();
    usageAtStart = null;
    return out;
  };

  const usageItem = (ref: TurnRef, durationMs: number | null): AdapterEvent | null => {
    if (!usageNow) return null;
    const start = usageAtStart ?? { input: 0, output: 0 };
    return {
      type: "item-updated",
      ...ref,
      nativeRef: `${ref.runId}:${ref.attempt}:usage`,
      kind: "usage",
      status: "done",
      payload: {
        inputTokens: Math.max(0, usageNow.input - start.input),
        outputTokens: Math.max(0, usageNow.output - start.output),
        costUsd: null,
        durationMs,
      },
    };
  };

  /** One notification of a subagent's own thread, for the turn its row is in. */
  const onAgent = (
    ref: TurnRef | null,
    agent: Agent,
    threadId: string,
    method: string,
    params: Json,
  ): AdapterEvent[] => {
    if (method === "thread/tokenUsage/updated") {
      const usage = isObject(params.tokenUsage) ? params.tokenUsage : {};
      agent.total = tokensOf(usage.total);
      // A thread forked from its parent's starts at the parent's totals: the first request tells.
      agent.base ??= less(agent.total, tokensOf(usage.last));
      const used = isObject(usage.last) ? Number(usage.last.totalTokens ?? 0) : 0;
      const window = Number(usage.modelContextWindow ?? 0);
      agent.context = {
        ...(used > 0 ? { contextUsed: used } : {}),
        ...(window > 0 ? { contextWindow: window } : {}),
      };
      return ref ? agentItem(ref, agent, "running") : [];
    }
    if (!ref) return [];
    if (method === "turn/started") return openAgent(ref, threadId, agent);
    if (method === "turn/completed") {
      const t = isObject(params.turn) ? params.turn : {};
      if (t.status === "failed") {
        return closeAgent(ref, agent, "failed", classifyError(t.error, null).message);
      }
      return closeAgent(ref, agent, t.status === "interrupted" ? "stopped" : "done");
    }
    if (method !== "item/started" && method !== "item/completed") return [];
    const item = isObject(params.item) ? params.item : null;
    if (!agent.nativeRef || !item || typeof item.id !== "string") return [];
    const completed = method === "item/completed";
    const activity = agentActivity(ref, item, completed, threadId);
    if (activity) return activity;
    const described = describe(item);
    if (!described) return [];
    const words = described.kind === "assistant-text" || described.kind === "reasoning-summary";
    // Its words are not streamed: they show once they are whole.
    if (words && (!completed || !described.payload.text)) return [];
    if (described.kind === "assistant-text") agent.said = str(described.payload.text);
    const nativeRef = `${threadId}:${item.id}`;
    if (described.kind === "file-change") {
      const changes = described.payload.changes as { preview: string }[];
      diffs.set(nativeRef, changes.map((c) => c.preview).join("\n"));
    }
    const out: AdapterEvent[] = [];
    if (!words && described.kind !== "compaction" && !agent.tools.has(nativeRef)) {
      agent.tools.add(nativeRef);
      out.push(...agentItem(ref, agent, "running"));
    }
    const images = completed ? imagesOf(item, keepImage) : [];
    out.push({
      type: "item-updated",
      ...ref,
      nativeRef,
      kind: described.kind,
      status: itemStatus(item, completed),
      payload: { ...described.payload, ...(images.length > 0 ? { images } : {}) },
      parentNativeRef: agent.nativeRef,
    });
    return out;
  };

  return {
    beginTurn(ref) {
      turn = ref;
      codexTurnId = null;
      failure = null;
      items.clear();
      steers.clear();
      usageAtStart = usageNow;
    },
    get activeTurn() {
      return turn;
    },
    get codexTurnId() {
      return codexTurnId;
    },
    setCodexTurnId(id) {
      codexTurnId = id;
    },
    expectSteer(messageId, text) {
      steers.set(messageId, text);
    },
    forgetSteer(messageId) {
      steers.delete(messageId);
    },
    agentAtWork(threadId) {
      const agent = agents.get(threadId);
      return turn && agent?.nativeRef ? { label: agent.label } : null;
    },
    fileChangePreview: (itemId, agentThreadId) =>
      diffs.get(agentThreadId ? `${agentThreadId}:${itemId}` : itemId),
    fail(f) {
      const ref = turn;
      const ended = endLate();
      if (!ref) return ended;
      return endTurn([...ended, { type: "turn-updated", phase: "failed", ...ref, failure: f }]);
    },
    endLate,
    get backgroundWork() {
      return [...agents.values()].some((agent) => agent.late !== null);
    },
    agentNotification(threadId, method, params) {
      const agent = agents.get(threadId);
      if (!agent) return [];
      const row = agent.nativeRef;
      const events = onAgent(agent.late ?? turn, agent, threadId, method, params);
      // A settled run takes a step only once it is over.
      return agent.late && row
        ? events.filter(
            (e) =>
              e.type === "item-updated" &&
              (e.nativeRef === row || (e.kind !== undefined && e.status !== "running")),
          )
        : events;
    },
    notification(method, params) {
      if (method === "account/rateLimits/updated") {
        const limits = isObject(params.rateLimits) ? params.rateLimits : {};
        const named = (["primary", "secondary"] as const).flatMap((id) =>
          isObject(limits[id]) ? [{ id, w: limits[id] }] : [],
        );
        // The exhausted window decides when work can go on; otherwise the latest reset.
        const exhausted = named.filter(
          ({ w }) => typeof w.usedPercent === "number" && w.usedPercent >= 100,
        );
        const resets = (exhausted.length > 0 ? exhausted : named)
          .map(({ w }) => (typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null))
          .filter((n): n is number => n !== null);
        if (resets.length > 0) resetAt = Math.max(...resets);
        const ref = turn;
        if (!ref || named.length === 0) return [];
        return [{ type: "limits-updated", ...ref, limits: codexLimits(limits) }];
      }
      if (method === "thread/tokenUsage/updated") {
        const usage = isObject(params.tokenUsage) ? params.tokenUsage : {};
        const total = isObject(usage.total) ? usage.total : {};
        const last = isObject(usage.last) ? usage.last : {};
        usageNow = {
          input: Number(total.inputTokens ?? 0),
          output: Number(total.outputTokens ?? 0),
        };
        usageAtStart ??= { input: 0, output: 0 };
        const ref = turn;
        if (!ref) return [];
        const window =
          typeof usage.modelContextWindow === "number" ? usage.modelContextWindow : null;
        return [
          {
            type: "usage-updated",
            ...ref,
            contextUsed: Number(last.totalTokens ?? 0),
            contextWindow: window,
          },
        ];
      }
      const ref = turn;
      if (!ref) return [];
      // A turn id other than ours (a fork or another client's turn) is not this run.
      if (codexTurnId && typeof params.turnId === "string" && params.turnId !== codexTurnId) {
        return [];
      }
      switch (method) {
        case "turn/started": {
          const t = isObject(params.turn) ? params.turn : {};
          if (!codexTurnId && typeof t.id === "string") codexTurnId = t.id;
          return [{ type: "turn-updated", phase: "started", ...ref }];
        }
        case "item/started":
        case "item/completed": {
          const item = isObject(params.item) ? params.item : null;
          if (!item || typeof item.id !== "string") return [];
          if (item.type === "userMessage") return steerRead(ref, item);
          const activity = agentActivity(ref, item, method === "item/completed", null);
          if (activity) return activity;
          const described = describe(item);
          if (!described) return [];
          const completed = method === "item/completed";
          if (described.kind === "file-change") {
            const changes = described.payload.changes as { preview: string }[];
            diffs.set(item.id, changes.map((c) => c.preview).join("\n"));
          }
          const known = items.get(item.id);
          const status = itemStatus(item, completed);
          if (!known) items.set(item.id, { kind: described.kind, output: "" });
          // Text items keep the streamed text when the completion carries none.
          const payload = { ...described.payload };
          if (
            (described.kind === "assistant-text" || described.kind === "reasoning-summary") &&
            !payload.text
          ) {
            delete payload.text;
          }
          if (described.kind === "command" && !payload.output && known?.output) {
            payload.output = capOutput(known.output);
          }
          // At completion and not before: a file may still be being written until then.
          const images = completed ? imagesOf(item, keepImage) : [];
          if (images.length > 0) payload.images = images;
          return [
            {
              type: "item-updated",
              ...ref,
              nativeRef: item.id,
              ...(known ? {} : { kind: described.kind }),
              status,
              payload,
            },
          ];
        }
        case "item/agentMessage/delta":
        case "item/reasoning/summaryTextDelta": {
          const itemId = str(params.itemId);
          if (!items.has(itemId)) return [];
          return [{ type: "output-delta", ...ref, nativeRef: itemId, text: str(params.delta) }];
        }
        case "item/commandExecution/outputDelta": {
          const itemId = str(params.itemId);
          const item = items.get(itemId);
          if (!item) return [];
          item.output += str(params.delta);
          return [
            {
              type: "item-updated",
              ...ref,
              nativeRef: itemId,
              status: "running",
              payload: { output: capOutput(item.output) },
            },
          ];
        }
        case "error": {
          if (params.willRetry !== true) failure = classifyError(params.error, resetAt);
          return [];
        }
        case "turn/completed": {
          const t = isObject(params.turn) ? params.turn : {};
          const status = str(t.status);
          const turnRef = typeof t.id === "string" ? { nativeTurnRef: t.id } : {};
          const duration = typeof t.durationMs === "number" ? t.durationMs : null;
          const usage = usageItem(ref, duration);
          const out: AdapterEvent[] = usage ? [usage] : [];
          if (status === "completed") {
            for (const agent of agents.values()) {
              if (agent.late || !agent.nativeRef) continue;
              out.push(...agentItem(ref, agent, "stopped", { leftRunning: true }));
              agent.late = ref;
            }
            out.push({ type: "turn-updated", phase: "ended", ...ref, ...turnRef });
          } else if (status === "interrupted") {
            out.push({
              type: "turn-updated",
              phase: "failed",
              ...ref,
              failure: { code: "cancelled", message: "Stopped." },
              ...turnRef,
            });
          } else {
            out.push({
              type: "turn-updated",
              phase: "failed",
              ...ref,
              failure: failure ?? classifyError(t.error, resetAt),
              ...turnRef,
            });
          }
          return endTurn(out);
        }
        default:
          return [];
      }
    },
  };
}

/**
 * Codex's usage windows (`primary`, `secondary`) as CodeForge's limits: from a turn's
 * `account/rateLimits/updated`, or from `account/rateLimits/read` between turns (decision 265).
 */
export function codexLimits(rateLimits: unknown): UsageLimit[] {
  const limits = isObject(rateLimits) ? rateLimits : {};
  return (["primary", "secondary"] as const).flatMap((id) => {
    const w = limits[id];
    if (!isObject(w)) return [];
    const used =
      typeof w.usedPercent === "number" ? Math.min(100, Math.max(0, w.usedPercent)) : null;
    return [
      {
        id,
        windowMinutes:
          typeof w.windowDurationMins === "number" && w.windowDurationMins > 0
            ? Math.round(w.windowDurationMins)
            : null,
        usedPercent: used === null ? null : Math.round(used),
        exceeded: used !== null && used >= 100,
        resetAt: typeof w.resetsAt === "number" ? w.resetsAt * 1000 : null,
      },
    ];
  });
}
