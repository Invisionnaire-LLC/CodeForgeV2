import type {
  AskAnswer,
  AskDetail,
  AskOption,
  AskQuestion,
  ItemKind,
  ItemPayload,
  RuntimeMode,
  UsageLimit,
} from "@codeforge/contracts";
import type { AdapterEvent, TurnFailure, TurnRef } from "@codeforge/core";

/**
 * The slice of the Claude Agent SDK's message shapes this adapter reads. Unknown messages and
 * fields are ignored: the CLI moves faster than any pinned schema.
 */
type Json = Record<string, unknown>;

export interface PermissionRequest {
  toolName: string;
  input: Json;
  toolUseID?: string | undefined;
  requestId?: string | undefined;
  title?: string | undefined;
  displayName?: string | undefined;
  description?: string | undefined;
  suggestions?: Json[] | undefined;
}

export type PermissionResult =
  | { behavior: "allow"; updatedInput: Json; updatedPermissions?: Json[] }
  | { behavior: "deny"; message: string };

const OUTPUT_HEAD = 8_000;
const OUTPUT_TAIL = 8_000;
const PREVIEW_MAX = 20_000;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null;
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/** Keeps the head and tail of long output, cut at code-point boundaries. */
export function capOutput(text: string): string {
  if (text.length <= OUTPUT_HEAD + OUTPUT_TAIL) return text;
  const chars = Array.from(text);
  if (chars.length <= OUTPUT_HEAD + OUTPUT_TAIL) return text;
  const omitted = chars.length - OUTPUT_HEAD - OUTPUT_TAIL;
  return `${chars.slice(0, OUTPUT_HEAD).join("")}\n… ${omitted} characters omitted …\n${chars.slice(-OUTPUT_TAIL).join("")}`;
}

function bounded(text: string): string {
  return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}\n…` : text;
}

/** A small line diff for edit previews: removed lines then added lines. */
export function editPreview(oldText: string, newText: string): string {
  const minus = oldText === "" ? [] : oldText.split("\n").map((l) => `-${l}`);
  const plus = newText === "" ? [] : newText.split("\n").map((l) => `+${l}`);
  return bounded([...minus, ...plus].join("\n"));
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (isObject(part) && part.type === "text" ? (str(part.text) ?? "") : ""))
    .join("");
}

export interface TranslatorOptions {
  /** The session's working directory, to show paths relative to the project. */
  cwd: string;
  /**
   * What a resumed conversation had cost when its last process ended. The CLI restores that
   * figure, so the totals it reports start from it.
   */
  restoredCostUsd?: number;
}

/** Input counts every token sent, the cached ones too; `cached` is the share read from cache. */
export interface AgentTokens {
  input: number;
  cached: number;
  output: number;
}

/** A subagent of the turn under way. */
interface Agent {
  /** Its requests by message id: one message arrives once per content block. */
  calls: Map<string, AgentTokens>;
  toolUses: number;
  model: string | undefined;
  /** The CLI's latest running figure, until the request it speaks of has arrived. */
  progress: { total: number; toolUses: number } | null;
  /** What its transcript says it spent, once it ended. */
  exact: AgentTokens | null;
  /** The call that started it has returned; it ends with a notification of its own. */
  background: boolean;
}

/** A task or a report of a subagent's: whole in most cases, never a whole transcript. */
const AGENT_TEXT = 4000;

export interface Translator {
  /** A user message was sent: events now belong to this turn. */
  beginTurn(turn: TurnRef): void;
  /**
   * The turn goes on after its result: the CLI took up a message steered in too late for the
   * turn it was sent into (decision 336).
   */
  continueTurn(turn: TurnRef): void;
  /** The user asked to stop; the turn's error result is then a cancellation. */
  markInterrupted(): void;
  message(message: unknown): AdapterEvent[];
  permission(request: PermissionRequest): { nativeRef: string; events: AdapterEvent[] };
  /** The process ended: fail the turn that was running, if any. */
  exit(reason: string): AdapterEvent[];
  /** Who the CLI says is signed in, for the run details of debug mode (decision 213). */
  setAccount(info: unknown): void;
  /**
   * A message saying one of the turn's subagents ended: where its transcript is, and its last
   * request's input and output together. The translator reads no files, so the adapter does and
   * gives the totals to `agentSpent` before this message (decision 333).
   */
  endedAgent(message: unknown): { id: string; transcript: string; last?: number } | null;
  agentSpent(id: string, tokens: AgentTokens | null): void;
  readonly nativeSessionId: string | null;
  readonly activeTurn: TurnRef | null;
  /** The session is being closed: its subagents still at work after their turn stop with it. */
  endLate(): AdapterEvent[];
  /** Whether subagents work on after their turn ended. */
  readonly backgroundWork: boolean;
}

interface OpenBlock {
  nativeRef: string;
  kind: ItemKind;
  text: string;
  /** Items open on their first text, so empty blocks (redacted thinking) never show. */
  opened: boolean;
}

interface ToolItem {
  kind: ItemKind;
  payload: ItemPayload;
  /** The subagent call it was made under, by its ref. */
  parent?: string | undefined;
}

const numberOf = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined;

/** Only what was reported: a detail the CLI left out is absent, never a guess. */
function reported(values: Json): Json {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined && value !== null),
  );
}

export function createTranslator(options: TranslatorOptions): Translator {
  const cwd = options.cwd.replace(/\\/g, "/").replace(/\/$/, "");
  let turn: TurnRef | null = null;
  let interrupted = false;
  /** The turn's start has been reported. */
  let started = false;
  /** The turn's first request is out and the model has not answered it. */
  let connecting = false;
  /** The CLI said it is compacting its conversation and has not said it finished. */
  let compacting = false;
  let nativeSessionId: string | null = null;
  let messageId = "";
  let lastTotalCost = options.restoredCostUsd ?? 0;
  let lastAssistantError: string | null = null;
  /**
   * The last main-chain transcript entry of the turn (assistant or user message). A rollback forks
   * the conversation at the kept turn's last entry (05, SDK `resumeSessionAt` guidance).
   */
  let lastEntryUuid: string | null = null;
  /** Tokens in the context window after the latest model call of the turn (05 rule 18). */
  let lastContext = 0;
  // A fork renumbers entries, so the ref names its own transcript: "<session id>/<entry uuid>".
  const turnRef = (): { nativeTurnRef?: string } =>
    lastEntryUuid && nativeSessionId
      ? { nativeTurnRef: `${nativeSessionId}/${lastEntryUuid}` }
      : {};
  let rateLimitResetAt: number | null = null;
  /**
   * What the CLI reports about a turn beyond its totals: the model that answered, the credential,
   * fast mode, timings. Kept on the usage item for debug mode (decision 213).
   */
  let sessionInfo: Json = {};
  let account: Json | null = null;
  let serviceTier: string | null = null;
  const answeredBy = new Set<string>();
  const subagentModels = new Set<string>();
  /** Each model's context window, as the CLI reported it when an earlier turn ended. */
  const windowOf = new Map<string, number>();
  /** The account's usage windows by type, as the CLI last reported each (05 rule 17). */
  const windows = new Map<string, UsageLimit>();
  const blocks = new Map<number, OpenBlock>();
  const streamedMessages = new Set<string>();
  const tools = new Map<string, ToolItem>();
  const agents = new Map<string, Agent>();
  /**
   * Background subagents that outlived their turn, with that turn: what they do later still
   * belongs to it (decision 357). Null once they ended, or when the user stopped the turn.
   */
  const late = new Map<string, TurnRef | null>();
  /** Steps of theirs under way: a settled run takes a step only once it is over. */
  const lateSteps = new Map<string, Extract<AdapterEvent, { type: "item-updated" }>>();
  /** The settled turn a call belongs to, by the subagent it is or was made under. */
  const lateTurn = (id: string | undefined): TurnRef | null | undefined => {
    for (let at = id; at; at = tools.get(at)?.parent) {
      const ref = late.get(at);
      if (ref !== undefined) return ref;
    }
    return undefined;
  };
  let fallbackCounter = 0;
  const fallbackRef = (prefix: string) => `${prefix}-${++fallbackCounter}`;

  const relative = (p: string | undefined): string | undefined => {
    if (!p) return p;
    const normalized = p.replace(/\\/g, "/");
    const lower = normalized.toLowerCase();
    const base = cwd.toLowerCase();
    return lower.startsWith(`${base}/`) ? normalized.slice(cwd.length + 1) : normalized;
  };

  function toolItem(name: string, input: Json): ToolItem {
    switch (name) {
      case "Bash":
        return {
          kind: "command",
          payload: {
            command: str(input.command) ?? "",
            description: str(input.description),
            output: "",
          },
        };
      case "Edit":
        return {
          kind: "file-change",
          payload: {
            changes: [
              {
                path: relative(str(input.file_path)),
                kind: "modified",
                preview: editPreview(str(input.old_string) ?? "", str(input.new_string) ?? ""),
              },
            ],
          },
        };
      case "MultiEdit": {
        const edits = Array.isArray(input.edits) ? input.edits.filter(isObject) : [];
        return {
          kind: "file-change",
          payload: {
            changes: [
              {
                path: relative(str(input.file_path)),
                kind: "modified",
                preview: bounded(
                  edits
                    .map((e) => editPreview(str(e.old_string) ?? "", str(e.new_string) ?? ""))
                    .join("\n…\n"),
                ),
              },
            ],
          },
        };
      }
      case "Write":
        return {
          kind: "file-change",
          payload: {
            changes: [
              {
                path: relative(str(input.file_path)),
                kind: "written",
                preview: editPreview("", str(input.content) ?? ""),
              },
            ],
          },
        };
      case "NotebookEdit":
        return {
          kind: "file-change",
          payload: { changes: [{ path: relative(str(input.notebook_path)), kind: "modified" }] },
        };
      case "TodoWrite": {
        const todos = Array.isArray(input.todos) ? input.todos.filter(isObject) : [];
        return {
          kind: "todo-list",
          payload: {
            entries: todos.map((t) => ({
              text: str(t.content) ?? "",
              state:
                t.status === "completed"
                  ? "done"
                  : t.status === "in_progress"
                    ? "in-progress"
                    : "pending",
            })),
          },
        };
      }
      case "WebSearch":
        return { kind: "web-search", payload: { query: str(input.query) } };
      case "WebFetch":
        return { kind: "web-fetch", payload: { url: str(input.url) } };
      case "Task":
      case "Agent":
        return {
          kind: "subagent",
          payload: {
            label: str(input.description) ?? name,
            agentType: str(input.subagent_type),
            prompt: str(input.prompt)?.slice(0, AGENT_TEXT),
          },
        };
      default: {
        const summary =
          relative(str(input.file_path)) ??
          str(input.pattern) ??
          str(input.path) ??
          JSON.stringify(input).slice(0, 200);
        return { kind: "tool-call", payload: { name, summary } };
      }
    }
  }

  function classify(errors: string[]): TurnFailure {
    const text = errors.join("\n");
    if (interrupted) return { code: "cancelled", message: "Stopped." };
    if (
      lastAssistantError === "rate_limit" ||
      /usage limit|limit reached|rate.?limit/i.test(text)
    ) {
      return {
        code: "usage_limit",
        message: text || "Usage limit reached.",
        ...(rateLimitResetAt ? { resetAt: rateLimitResetAt } : {}),
      };
    }
    if (lastAssistantError === "authentication_failed" || /log ?in|authenticat/i.test(text)) {
      return { code: "auth_required", message: text || "Sign in again." };
    }
    return { code: "provider_error", message: text || "The agent reported an error." };
  }

  /** What a subagent has spent so far, as a patch for its item. */
  function agentSpend(agent: Agent): ItemPayload {
    const sum = { input: 0, cached: 0, output: 0 };
    for (const call of agent.calls.values()) {
      sum.input += call.input;
      sum.cached += call.cached;
      sum.output += call.output;
    }
    // A transcript with less than what was seen here is not all written yet.
    const spent = agent.exact && agent.exact.input >= sum.input ? agent.exact : sum;
    const latest = [...agent.calls.values()].at(-1);
    const window = agent.model ? windowOf.get(agent.model) : undefined;
    return {
      inputTokens: spent.input,
      cachedTokens: spent.cached,
      outputTokens: spent.output,
      toolUses: agent.toolUses,
      ...(latest ? { contextUsed: latest.input + latest.output } : {}),
      ...(window ? { contextWindow: window } : {}),
      ...(agent.model ? { model: agent.model } : {}),
    };
  }

  /**
   * A subagent's messages carry a placeholder for their output. The CLI's running figure is its
   * latest request's input and output together, so the difference is that request's output, near
   * enough until the transcript gives the exact one. It may speak of a request whose message has
   * not arrived: the tool count tells.
   */
  function estimateOutput(agent: Agent) {
    const call = [...agent.calls.values()].at(-1);
    if (!call || !agent.progress || agent.toolUses < agent.progress.toolUses) return false;
    const output = agent.progress.total - call.input;
    agent.progress = null;
    if (output <= call.output) return false;
    call.output = output;
    return true;
  }

  function onTask(message: Json, ref: TurnRef): AdapterEvent[] {
    const id = str(message.tool_use_id);
    const agent = id ? agents.get(id) : undefined;
    if (!id || !agent) return [];
    const usage = isObject(message.usage) ? message.usage : {};
    const update = (status: "running" | "done" | "failed" | "stopped", payload: ItemPayload) => ({
      type: "item-updated" as const,
      ...ref,
      nativeRef: id,
      status,
      payload,
    });
    if (message.subtype === "task_progress") {
      const total = numberOf(usage.total_tokens);
      if (total === undefined) return [];
      agent.progress = { total, toolUses: numberOf(usage.tool_uses) ?? 0 };
      return estimateOutput(agent) ? [update("running", agentSpend(agent))] : [];
    }
    if (message.subtype !== "task_notification") return [];
    const last = numberOf(usage.total_tokens);
    if (last !== undefined) {
      agent.progress = { total: last, toolUses: numberOf(usage.tool_uses) ?? 0 };
      estimateOutput(agent);
    }
    agent.toolUses = Math.max(agent.toolUses, numberOf(usage.tool_uses) ?? 0);
    // One in the foreground ends with its call's result, which follows.
    if (!agent.background) return [update("running", agentSpend(agent))];
    agents.delete(id);
    const status =
      message.status === "completed" ? "done" : message.status === "failed" ? "failed" : "stopped";
    const summary = str(message.summary)?.slice(0, AGENT_TEXT);
    return [
      update(status, {
        ...agentSpend(agent),
        ...(summary ? (status === "failed" ? { error: summary } : { result: summary }) : {}),
      }),
    ];
  }

  /** Work of a subagent whose turn has ended, or of one it started (decision 357). */
  function onLate(raw: Json, id: string, ref: TurnRef): AdapterEvent[] {
    const out: AdapterEvent[] = [];
    if (raw.type === "system") {
      if (str(raw.subtype)?.startsWith("task_")) out.push(...onTask(raw, ref));
    } else if (raw.type === "assistant") onAssistant(raw, out, ref, id);
    else if (raw.type === "user") onUser(raw, out, ref);
    return out.flatMap((event) => {
      if (event.type !== "item-updated") return [];
      const { nativeRef } = event;
      if (late.has(nativeRef)) {
        if (event.status !== "running") late.set(nativeRef, null);
        return [event];
      }
      const begun = lateSteps.get(nativeRef);
      const step = begun
        ? { ...begun, ...event, payload: { ...begun.payload, ...event.payload } }
        : event;
      if (event.status === "running") {
        lateSteps.set(nativeRef, step);
        return [];
      }
      lateSteps.delete(nativeRef);
      return [step];
    });
  }

  /** The process is going: what still worked in it ends with it. */
  function endLate(): AdapterEvent[] {
    const out: AdapterEvent[] = [];
    for (const [id, ref] of late) {
      if (!ref) continue;
      late.set(id, null);
      out.push({ type: "item-updated", ...ref, nativeRef: id, status: "stopped", payload: {} });
    }
    lateSteps.clear();
    return out;
  }

  function onStreamEvent(event: Json, out: AdapterEvent[], ref: TurnRef) {
    switch (event.type) {
      case "message_start": {
        const message = isObject(event.message) ? event.message : {};
        messageId = str(message.id) ?? fallbackRef("message");
        blocks.clear();
        return;
      }
      case "content_block_start": {
        const block = isObject(event.content_block) ? event.content_block : {};
        const index = Number(event.index);
        const kind: ItemKind | null =
          block.type === "text"
            ? "assistant-text"
            : block.type === "thinking"
              ? "reasoning-summary"
              : null;
        if (!kind) return;
        const nativeRef = `${messageId}:${index}`;
        blocks.set(index, { nativeRef, kind, text: "", opened: false });
        streamedMessages.add(`${messageId}:${kind}`);
        return;
      }
      case "content_block_delta": {
        const open = blocks.get(Number(event.index));
        const delta = isObject(event.delta) ? event.delta : {};
        const text =
          delta.type === "text_delta"
            ? str(delta.text)
            : delta.type === "thinking_delta"
              ? str(delta.thinking)
              : undefined;
        if (!open || !text) {
          // A tool call being written, or thinking kept from view: nothing to show, but at work.
          out.push({ type: "activity", ...ref });
          return;
        }
        if (!open.opened) {
          open.opened = true;
          out.push({
            type: "item-updated",
            ...ref,
            nativeRef: open.nativeRef,
            kind: open.kind,
            status: "running",
            payload: { text: "" },
          });
        }
        open.text += text;
        out.push({ type: "output-delta", ...ref, nativeRef: open.nativeRef, text });
        return;
      }
      case "content_block_stop": {
        const index = Number(event.index);
        const open = blocks.get(index);
        if (!open) return;
        blocks.delete(index);
        if (!open.opened) return;
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: open.nativeRef,
          // A block cut short by Stop still closes normally; it is partial, never done.
          status: interrupted ? "stopped" : "done",
          payload: { text: open.text },
        });
        return;
      }
      default:
        return;
    }
  }

  function onAssistant(message: Json, out: AdapterEvent[], ref: TurnRef, parent?: string) {
    const body = isObject(message.message) ? message.message : {};
    const id = str(body.id) ?? messageId;
    // A subagent's errors are its own; they never classify the turn.
    if (!parent && str(message.error)) lastAssistantError = str(message.error) ?? null;
    const nested = parent ? { parentNativeRef: parent } : {};
    const model = str(body.model);
    // "<synthetic>" marks a message the CLI wrote itself, not a model's answer.
    if (model && model !== "<synthetic>") (parent ? subagentModels : answeredBy).add(model);
    if (!parent && isObject(body.usage)) serviceTier = str(body.usage.service_tier) ?? serviceTier;
    const content = Array.isArray(body.content) ? body.content.filter(isObject) : [];
    const agent = parent ? agents.get(parent) : undefined;
    if (agent) {
      const usage = isObject(body.usage) ? body.usage : {};
      const cached = numberOf(usage.cache_read_input_tokens) ?? 0;
      agent.calls.set(id, {
        input:
          (numberOf(usage.input_tokens) ?? 0) +
          cached +
          (numberOf(usage.cache_creation_input_tokens) ?? 0),
        cached,
        output: Math.max(numberOf(usage.output_tokens) ?? 0, agent.calls.get(id)?.output ?? 0),
      });
      if (model && model !== "<synthetic>") agent.model = model;
    }
    content.forEach((block, n) => {
      if (block.type === "text" || block.type === "thinking") {
        const kind: ItemKind = block.type === "text" ? "assistant-text" : "reasoning-summary";
        // With partial messages on, text already streamed; this is the fallback when it did not.
        if (streamedMessages.has(`${id}:${kind}`)) return;
        const text = str(block.text) ?? str(block.thinking) ?? "";
        if (!text) return;
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: `${id}:full:${n}`,
          kind,
          status: "done",
          payload: { text },
          ...nested,
        });
        return;
      }
      if (block.type === "tool_use") {
        const toolUseId = str(block.id);
        if (!toolUseId || tools.has(toolUseId)) return;
        const item = toolItem(str(block.name) ?? "tool", isObject(block.input) ? block.input : {});
        tools.set(toolUseId, { ...item, parent });
        if (item.kind === "subagent") {
          agents.set(toolUseId, {
            calls: new Map(),
            toolUses: 0,
            model: undefined,
            progress: null,
            exact: null,
            background: false,
          });
        }
        if (agent) agent.toolUses += 1;
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: toolUseId,
          kind: item.kind,
          status: "running",
          payload: item.payload,
          ...nested,
        });
      }
    });
    if (parent && agent) {
      estimateOutput(agent);
      out.push({
        type: "item-updated",
        ...ref,
        nativeRef: parent,
        status: "running",
        payload: agentSpend(agent),
      });
    }
  }

  function onUser(message: Json, out: AdapterEvent[], ref: TurnRef) {
    const body = isObject(message.message) ? message.message : {};
    const content = Array.isArray(body.content) ? body.content.filter(isObject) : [];
    // The CLI's own record of the result, which belongs to the message's one tool call.
    const record =
      content.filter((b) => b.type === "tool_result").length === 1 &&
      isObject(message.tool_use_result)
        ? message.tool_use_result
        : {};
    for (const block of content) {
      if (block.type !== "tool_result") continue;
      const toolUseId = str(block.tool_use_id);
      const tool = toolUseId ? tools.get(toolUseId) : undefined;
      if (!toolUseId || !tool) continue;
      const failed = block.is_error === true;
      const text = toolResultText(block.content);
      const agent = agents.get(toolUseId);
      if (agent && !failed && record.status === "async_launched") {
        // Launched, not finished: it works on beside the turn (decision 333).
        agent.background = true;
        agent.model ??= str(record.resolvedModel);
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: toolUseId,
          status: "running",
          payload: { background: true, ...(agent.model ? { model: agent.model } : {}) },
        });
        continue;
      }
      if (agent) {
        agents.delete(toolUseId);
        // Its own words, without what the CLI adds around them for the main agent.
        const said = (toolResultText(record.content) || text).slice(0, AGENT_TEXT);
        out.push({
          type: "item-updated",
          ...ref,
          nativeRef: toolUseId,
          status: failed ? "failed" : "done",
          payload: failed ? { error: said } : { result: said },
        });
        continue;
      }
      const patch: ItemPayload =
        tool.kind === "command"
          ? { output: capOutput(text) }
          : tool.kind === "file-change" || tool.kind === "todo-list"
            ? failed
              ? { error: capOutput(text) }
              : {}
            : { result: text.slice(0, 500), ...(failed ? { error: text.slice(0, 2000) } : {}) };
      out.push({
        type: "item-updated",
        ...ref,
        nativeRef: toolUseId,
        status: failed ? "failed" : "done",
        payload: patch,
      });
    }
  }

  function onResult(message: Json, out: AdapterEvent[], ref: TurnRef) {
    const usage = isObject(message.usage) ? message.usage : {};
    const totalCost = typeof message.total_cost_usd === "number" ? message.total_cost_usd : null;
    // Cost is cumulative (and restored on resume): this turn's share is the difference. A total
    // below the last one is a count that started again, so all of it is this turn's.
    const turnCost =
      totalCost === null ? null : totalCost < lastTotalCost ? totalCost : totalCost - lastTotalCost;
    if (totalCost !== null) lastTotalCost = totalCost;
    out.push({
      type: "item-updated",
      ...ref,
      nativeRef: `${ref.runId}:${ref.attempt}:usage`,
      kind: "usage",
      status: "done",
      payload: {
        inputTokens:
          Number(usage.input_tokens ?? 0) +
          Number(usage.cache_read_input_tokens ?? 0) +
          Number(usage.cache_creation_input_tokens ?? 0),
        outputTokens: Number(usage.output_tokens ?? 0),
        costUsd: turnCost,
        durationMs: typeof message.duration_ms === "number" ? message.duration_ms : null,
        debug: reported({
          ...sessionInfo,
          fastMode: str(message.fast_mode_state) ?? sessionInfo.fastMode,
          models: [...answeredBy],
          subagentModels: subagentModels.size > 0 ? [...subagentModels] : undefined,
          serviceTier,
          firstTokenMs: numberOf(message.ttft_ms),
          turns: numberOf(message.num_turns),
          newInputTokens: numberOf(usage.input_tokens),
          cacheReadTokens: numberOf(usage.cache_read_input_tokens),
          cacheWriteTokens: numberOf(usage.cache_creation_input_tokens),
          sessionId: nativeSessionId,
          account,
        }),
      },
    });
    // The window size comes from the CLI's own report, never a table (05 rule 18).
    for (const [id, usage] of Object.entries(
      isObject(message.modelUsage) ? message.modelUsage : {},
    )) {
      const window = isObject(usage) ? numberOf(usage.contextWindow) : undefined;
      // A model run with the long window is listed as "<id>[1m]"; its messages name it without.
      const model = id.replace(/\[.*\]$/, "");
      if (window) windowOf.set(model, Math.max(window, windowOf.get(model) ?? 0));
    }
    const windows = isObject(message.modelUsage)
      ? Object.values(message.modelUsage)
          .filter(isObject)
          .map((m) => Number(m.contextWindow ?? 0))
          .filter((n) => n > 0)
      : [];
    if (lastContext > 0) {
      out.push({
        type: "usage-updated",
        ...ref,
        contextUsed: lastContext,
        contextWindow: windows.length > 0 ? Math.max(...windows) : null,
      });
    }
    for (const [id, agent] of agents) {
      if (!agent.background || lateTurn(id) !== undefined) continue;
      // After a stop the run's end settles it, as it does every open item.
      late.set(id, interrupted ? null : ref);
      if (interrupted) continue;
      out.push({
        type: "item-updated",
        ...ref,
        nativeRef: id,
        status: "stopped",
        payload: { ...agentSpend(agent), leftRunning: true },
      });
    }
    // Those still at work are followed on; the rest of the turn's are done with.
    for (const id of agents.keys()) if (!lateTurn(id)) agents.delete(id);
    const failed = message.subtype !== "success" || message.is_error === true;
    if (failed) {
      const errors = Array.isArray(message.errors) ? message.errors.map(String) : [];
      const resultText = str(message.result);
      out.push({
        type: "turn-updated",
        phase: "failed",
        ...ref,
        failure: classify(errors.length > 0 ? errors : resultText ? [resultText] : []),
        ...turnRef(),
      });
    } else {
      out.push({ type: "turn-updated", phase: "ended", ...ref, ...turnRef() });
    }
    turn = null;
    interrupted = false;
    lastAssistantError = null;
    for (const id of [...tools.keys()].filter((id) => !lateTurn(id))) tools.delete(id);
    blocks.clear();
  }

  /** The compaction is over: the turn waits for its first answer again, or the model is at work. */
  function endCompaction(ref: TurnRef): AdapterEvent[] {
    if (!compacting) return [];
    compacting = false;
    return [{ type: "startup-updated", startup: connecting ? "connecting" : null, ...ref }];
  }

  return {
    beginTurn(next) {
      turn = next;
      interrupted = false;
      started = false;
      connecting = false;
      compacting = false;
      lastEntryUuid = null;
      answeredBy.clear();
      subagentModels.clear();
      serviceTier = null;
    },
    continueTurn(next) {
      turn = next;
    },
    setAccount(info) {
      if (!isObject(info)) return;
      account = reported({
        email: str(info.email),
        organization: str(info.organization),
        subscriptionType: str(info.subscriptionType),
        tokenSource: str(info.tokenSource),
        apiProvider: str(info.apiProvider),
      });
    },
    endedAgent(raw) {
      if (!isObject(raw) || raw.subtype !== "task_notification") return null;
      const id = str(raw.tool_use_id);
      const transcript = str(raw.output_file);
      if (!id || !transcript || !agents.has(id)) return null;
      const last = isObject(raw.usage) ? numberOf(raw.usage.total_tokens) : undefined;
      return { id, transcript, ...(last === undefined ? {} : { last }) };
    },
    agentSpent(id, tokens) {
      const agent = agents.get(id);
      if (agent) agent.exact = tokens;
    },
    markInterrupted() {
      interrupted = true;
    },
    message(raw) {
      if (!isObject(raw)) return [];
      if (raw.type === "system" && raw.subtype === "init") {
        sessionInfo = reported({
          sessionModel: str(raw.model),
          apiKeySource: str(raw.apiKeySource),
          cliVersion: str(raw.claude_code_version),
          fastMode: str(raw.fast_mode_state),
          permissionMode: str(raw.permissionMode),
          effort: str(raw.effort),
        });
        const id = str(raw.session_id);
        if (!id || id === nativeSessionId) return [];
        nativeSessionId = id;
        // Stored by the core so a later session can resume this conversation.
        return turn ? [{ type: "session-updated", ...turn, nativeSessionId: id }] : [];
      }
      if (raw.type === "system" && raw.subtype === "compact_boundary") {
        // The CLI compacted its context: a marker in the timeline (04, compaction).
        return turn
          ? [
              {
                type: "item-updated",
                ...turn,
                nativeRef: str(raw.uuid) ?? fallbackRef("compaction"),
                kind: "compaction",
                status: "done",
                payload: {},
              },
              ...endCompaction(turn),
            ]
          : [];
      }
      if (raw.type === "rate_limit_event") {
        const info = isObject(raw.rate_limit_info) ? raw.rate_limit_info : {};
        const resets = Number(info.resetsAt);
        const resetAt =
          Number.isFinite(resets) && resets > 0
            ? // Seconds or milliseconds: anything before 2001 in ms must be seconds.
              resets < 1e12
              ? resets * 1000
              : resets
            : null;
        if (resetAt !== null) rateLimitResetAt = resetAt;
        const type = str(info.rateLimitType) ?? "default";
        const exceeded = info.status === "rejected";
        const utilization = typeof info.utilization === "number" ? info.utilization : null;
        const usedPercent =
          utilization !== null
            ? Math.min(100, Math.max(0, utilization <= 1 ? utilization * 100 : utilization))
            : exceeded
              ? 100
              : null;
        windows.set(type, {
          id: type,
          windowMinutes: type === "five_hour" ? 300 : type.startsWith("seven_day") ? 10_080 : null,
          usedPercent: usedPercent === null ? null : Math.round(usedPercent),
          exceeded,
          resetAt,
        });
        return turn ? [{ type: "limits-updated", ...turn, limits: [...windows.values()] }] : [];
      }
      const lateId = str(raw.type === "system" ? raw.tool_use_id : raw.parent_tool_use_id);
      const lateRef = lateTurn(lateId);
      if (lateId && lateRef !== undefined) return lateRef ? onLate(raw, lateId, lateRef) : [];
      const ref = turn;
      if (!ref) return [];
      if (raw.type === "system") {
        if (str(raw.subtype)?.startsWith("task_")) return onTask(raw, ref);
        if (raw.subtype !== "status") return [];
        if (raw.status === "compacting") {
          // The CLI is summarizing its conversation, which can take minutes and streams nothing.
          // It repeats the status as the summary grows: only the first one is news.
          if (compacting) return [];
          compacting = true;
          const begun: AdapterEvent[] = [];
          if (!started) {
            // The compaction proves the turn started; its first request follows the summary.
            started = true;
            connecting = true;
            begun.push({ type: "turn-updated", phase: "started", ...ref });
          }
          begun.push({ type: "startup-updated", startup: "compacting", ...ref });
          return begun;
        }
        if (compacting) {
          // The summary's own request is not the turn's; a cleared status ends the compaction.
          return raw.status === null || raw.status === undefined ? endCompaction(ref) : [];
        }
        // The CLI is sending a request to the model. A turn's first one proves the turn started
        // and is its startup; later ones are the model at work.
        if (raw.status !== "requesting" || started) return [];
        started = true;
        connecting = true;
        return [
          { type: "turn-updated", phase: "started", ...ref },
          { type: "startup-updated", startup: "connecting", ...ref },
        ];
      }
      const parent = str(raw.parent_tool_use_id);
      if (parent) {
        // A subagent's own work, nested under the call that ran it. It never ends the turn, moves
        // the rollback point or counts toward the context meter (05 rule 14). Its partial
        // streams are skipped: the full messages follow.
        const nested: AdapterEvent[] = [];
        if (raw.type === "assistant") onAssistant(raw, nested, ref, parent);
        else if (raw.type === "user") onUser(raw, nested, ref);
        return nested;
      }
      const out: AdapterEvent[] = [];
      if ((raw.type === "assistant" || raw.type === "user") && typeof raw.uuid === "string") {
        lastEntryUuid = raw.uuid;
      }
      if (raw.type === "assistant" && isObject(raw.message) && isObject(raw.message.usage)) {
        const u = raw.message.usage;
        lastContext =
          Number(u.input_tokens ?? 0) +
          Number(u.cache_read_input_tokens ?? 0) +
          Number(u.cache_creation_input_tokens ?? 0) +
          Number(u.output_tokens ?? 0);
      }
      switch (raw.type) {
        case "stream_event":
          if (isObject(raw.event)) onStreamEvent(raw.event, out, ref);
          break;
        case "assistant":
          onAssistant(raw, out, ref);
          break;
        case "user":
          onUser(raw, out, ref);
          break;
        case "result":
          onResult(raw, out, ref);
          break;
        default:
          break;
      }
      // Any traffic for the turn proves it started: output, or the model's first answer.
      const answered = !started && raw.type === "stream_event";
      const shown = out.some((e) => e.type !== "activity");
      if ((shown || answered) && !out.some((e) => e.type === "turn-updated")) {
        out.unshift({ type: "turn-updated", phase: "started", ...ref });
      }
      started = true;
      if (connecting || compacting) {
        // The model answered: what follows is thinking or output, not startup or a compaction.
        connecting = false;
        compacting = false;
        out.unshift({ type: "startup-updated", startup: null, ...ref });
      }
      return out;
    },
    permission(request) {
      const nativeRef = request.toolUseID ?? request.requestId ?? fallbackRef("permission");
      const ref = turn;
      if (!ref) return { nativeRef, events: [] };
      // A subagent's ask says whose it is (decision 334).
      const parent = tools.get(nativeRef)?.parent;
      const label = parent ? str(tools.get(parent)?.payload.label) : undefined;
      const asker = label ? { agent: label } : {};
      if (request.toolName === "AskUserQuestion") {
        const questions: AskQuestion[] = (
          Array.isArray(request.input.questions) ? request.input.questions.filter(isObject) : []
        ).map((q) => ({
          question: str(q.question) ?? "",
          header: str(q.header),
          multiSelect: q.multiSelect === true,
          options: (Array.isArray(q.options) ? q.options.filter(isObject) : []).map((o) => ({
            label: str(o.label) ?? "",
            description: str(o.description),
          })),
          allowOther: true,
        }));
        return {
          nativeRef,
          events: [
            {
              type: "ask-opened",
              ...ref,
              nativeRef,
              kind: "question",
              prompt: "The agent has a question.",
              detail: { toolName: request.toolName, ...asker },
              options: [],
              questions,
            },
          ],
        };
      }
      const input = request.input;
      const tool = toolItem(request.toolName, input);
      const change = Array.isArray(tool.payload.changes) ? tool.payload.changes[0] : undefined;
      const detail: AskDetail = {
        toolName: request.displayName ?? request.toolName,
        ...(str(input.command) ? { command: str(input.command) } : {}),
        ...(isObject(change) && str(change.path) ? { path: str(change.path) } : {}),
        ...(isObject(change) && str(change.preview) ? { preview: str(change.preview) } : {}),
        ...asker,
      };
      const options: AskOption[] = [
        { id: "allow", label: "Allow", tone: "approve" },
        ...(request.suggestions && request.suggestions.length > 0
          ? [
              {
                id: "allow-session",
                label: "Allow for this session",
                tone: "approve-always" as const,
              },
            ]
          : []),
        { id: "deny", label: "Deny", tone: "deny" },
      ];
      return {
        nativeRef,
        events: [
          {
            type: "ask-opened",
            ...ref,
            nativeRef,
            kind: "approval",
            prompt: request.title ?? `Allow ${request.displayName ?? request.toolName}?`,
            detail,
            options,
            questions: [],
          },
        ],
      };
    },
    exit(reason) {
      const ref = turn;
      turn = null;
      const ended = endLate();
      if (!ref) return ended;
      return [
        ...ended,
        {
          type: "turn-updated",
          phase: "failed",
          ...ref,
          failure: interrupted
            ? { code: "cancelled", message: "Stopped." }
            : { code: "process_lost", message: `The agent stopped unexpectedly (${reason}).` },
          ...turnRef(),
        },
      ];
    },
    get nativeSessionId() {
      return nativeSessionId;
    },
    get activeTurn() {
      return turn;
    },
    endLate,
    get backgroundWork() {
      return [...late.values()].some((ref) => ref !== null);
    },
  };
}

/**
 * Whether a tool the CLI asks about is allowed without asking the user: everything in full access
 * except a question, which is the agent asking the user something, not for permission
 * (decision 221).
 */
export function allowedUnasked(mode: RuntimeMode, toolName: string): boolean {
  return mode === "full-access" && toolName !== "AskUserQuestion";
}

/**
 * The SDK's permission result for a user's answer. "Allow for this session" scopes the provider's
 * suggested rules to the session so CodeForge never writes the user's settings files.
 */
export function permissionResult(answer: AskAnswer, request: PermissionRequest): PermissionResult {
  if ("decline" in answer) {
    return { behavior: "deny", message: answer.decline.feedback?.trim() || "The user declined." };
  }
  if ("answers" in answer) {
    return { behavior: "allow", updatedInput: { ...request.input, answers: answer.answers } };
  }
  if (answer.optionId === "deny") return { behavior: "deny", message: "The user denied this." };
  if (answer.optionId === "allow-session") {
    return {
      behavior: "allow",
      updatedInput: request.input,
      updatedPermissions: (request.suggestions ?? []).map((s) => ({
        ...s,
        destination: "session",
      })),
    };
  }
  return { behavior: "allow", updatedInput: request.input };
}
