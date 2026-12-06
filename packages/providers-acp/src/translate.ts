import type { AskDetail, AskOption, ErrorCode, ItemKind, ItemStatus } from "@codeforge/contracts";
import type { AdapterEvent, TurnFailure, TurnRef } from "@codeforge/core";

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);

/** Tool output kept per item: head and tail, cut on code-point boundaries (05 rule 19). */
function capText(text: string, max = 32_000): string {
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

/**
 * Tool output that is one Markdown code block, unwrapped: ACP text content may be Markdown, and
 * tool cards already show output as code. Anything else is kept as sent.
 */
function unfenced(text: string): string {
  const block = /^(`{3,}|~{3,})[^\n`]*\n([\s\S]*?)\n?\1[ \t]*$/.exec(text.trim());
  if (!block?.[1] || block[2] === undefined || block[2].includes(block[1])) return text;
  return block[2];
}

/** ACP's error codes (spec, schema: ErrorCode). */
export const AUTH_REQUIRED = -32000;
export const RESOURCE_NOT_FOUND = -32002;

/**
 * A failed request onto CodeForge's codes (05 rule 10). `auth_required` is ACP's own code; ACP has
 * no code for quotas, so their wording is the only signal, read the same way for every agent.
 */
export function classifyFailure(code: number | null, message: string): TurnFailure {
  let out: ErrorCode = "provider_error";
  if (code === AUTH_REQUIRED) out = "auth_required";
  else if (/rate.?limit|quota|usage limit|too many requests|resource.?exhausted/i.test(message)) {
    out = "usage_limit";
  }
  return { code: out, message: message || "The agent reported an error." };
}

/** Why a turn stopped (spec, prompt turn: stop reasons), when it did not simply end. */
const STOPPED: Record<string, TurnFailure> = {
  cancelled: { code: "cancelled", message: "Stopped." },
  max_tokens: { code: "provider_error", message: "The agent reached its token limit." },
  max_turn_requests: {
    code: "provider_error",
    message: "The agent reached its limit of model requests for one turn.",
  },
  refusal: { code: "provider_error", message: "The agent refused to continue." },
};

const TOOL_STATUS: Record<string, ItemStatus> = {
  pending: "running",
  in_progress: "running",
  completed: "done",
  failed: "failed",
};

const PLAN_STATE: Record<string, string> = {
  pending: "pending",
  in_progress: "in-progress",
  completed: "done",
};

/** The text of a content block; other block types are named, not shown. */
function blockText(block: unknown): string {
  if (!isObject(block)) return "";
  switch (block.type) {
    case "text":
      return str(block.text);
    case "resource_link":
      return str(block.uri);
    case "resource":
      return isObject(block.resource) ? str(block.resource.text) || str(block.resource.uri) : "";
    default:
      return "";
  }
}

interface ToolCall {
  title: string;
  kind: string;
  name: string;
  status: string;
  content: Json[];
  locations: Json[];
}

/** A tool call's text output and its diffs, from its content (spec, tool calls: content). */
function toolContent(call: ToolCall) {
  const text = call.content
    .filter((c) => c.type === "content")
    .map((c) => blockText(c.content))
    .filter(Boolean)
    .join("\n");
  const diffs = call.content.filter((c) => c.type === "diff");
  return { text: unfenced(text), diffs };
}

function diffPreview(diff: Json): string {
  const lines = (s: string, mark: string) =>
    s
      .split("\n")
      .map((l) => `${mark}${l}`)
      .join("\n");
  const before = typeof diff.oldText === "string" ? lines(diff.oldText, "-") : "";
  const after = lines(str(diff.newText), "+");
  return capText(
    [`--- ${str(diff.path)}`, `+++ ${str(diff.path)}`, before, after].filter(Boolean).join("\n"),
    8000,
  );
}

/**
 * The item a tool call shows as. Only ACP's own categories decide it (`kind`, diffs), so every
 * agent maps the same way: commands, file changes, fetches, and a generic tool card for the rest.
 */
function describe(call: ToolCall): { kind: ItemKind; payload: Json } {
  const { text, diffs } = toolContent(call);
  const where = str(call.locations[0]?.path);
  const error = call.status === "failed" && text ? { error: capText(text, 2000) } : {};
  if (diffs.length > 0) {
    return {
      kind: "file-change",
      payload: {
        changes: diffs.map((d) => ({
          path: str(d.path),
          kind: typeof d.oldText === "string" ? "modified" : "written",
          preview: diffPreview(d),
        })),
      },
    };
  }
  switch (call.kind) {
    case "execute":
      return { kind: "command", payload: { command: call.title, output: capText(text) } };
    case "fetch":
      return { kind: "web-fetch", payload: { url: call.title, ...error } };
    default:
      return {
        kind: "tool-call",
        payload: { name: call.title || call.name || "Tool", summary: where, ...error },
      };
  }
}

/** How an approval option looks; the option id goes back to the agent unchanged (05 rule 3). */
const TONE: Record<string, AskOption["tone"]> = {
  allow_once: "approve",
  allow_always: "approve-always",
  reject_once: "deny",
  reject_always: "deny",
};

export function permissionOptions(options: unknown): AskOption[] {
  return list(options).map((o) => ({
    id: str(o.optionId),
    label: str(o.name) || str(o.optionId),
    tone: TONE[str(o.kind)] ?? "neutral",
  }));
}

/**
 * The option a plain "Deny" picks: the agent's own one-time rejection first. None offered means
 * the request is answered as cancelled, which every agent must treat as not approved.
 */
export function declineOption(options: unknown): string | null {
  const all = list(options);
  const pick = (kind: string) => all.find((o) => o.kind === kind)?.optionId;
  const id = pick("reject_once") ?? pick("reject_always");
  return typeof id === "string" ? id : null;
}

interface TextItem {
  nativeRef: string;
  kind: "assistant-text" | "reasoning-summary";
  messageId: string | null;
}

export interface AcpTranslator {
  beginTurn(ref: TurnRef): void;
  /** Maps one `session/update` for this session to normalized events. */
  update(update: Json): AdapterEvent[];
  /** What an approval card shows for a permission request's tool call (spec: security). */
  askDetail(toolCall: Json): { prompt: string; detail: AskDetail };
  /** The `session/prompt` response came back with this stop reason. */
  end(stopReason: string): AdapterEvent[];
  /** The turn ends without a stop reason (a failed request or the process exited). */
  fail(failure: TurnFailure): AdapterEvent[];
  readonly activeTurn: TurnRef | null;
}

/**
 * Pure mapping of ACP session updates to adapter events (05). Unknown update types are skipped:
 * agents add variants faster than any pinned schema, and ACP reserves unknown values for later.
 */
export function createAcpTranslator(): AcpTranslator {
  let turn: TurnRef | null = null;
  let text: TextItem | null = null;
  let counter = 0;
  let planned = false;
  const tools = new Map<string, ToolCall>();

  const ref = () => turn as TurnRef;
  const localRef = (what: string) => {
    counter += 1;
    const r = ref();
    return `${r.runId}:${r.attempt}:${what}${counter}`;
  };

  /** Closes the message being streamed: a tool call or plan between chunks starts a new one. */
  const closeText = (): AdapterEvent[] => {
    if (!text || !turn) return [];
    const done: AdapterEvent = {
      type: "item-updated",
      ...turn,
      nativeRef: text.nativeRef,
      status: "done",
    };
    text = null;
    return [done];
  };

  const chunk = (kind: TextItem["kind"], update: Json): AdapterEvent[] => {
    const delta = blockText(update.content);
    const messageId = typeof update.messageId === "string" ? update.messageId : null;
    const out: AdapterEvent[] = [];
    const same =
      text !== null &&
      text.kind === kind &&
      (messageId === null || text.messageId === null || text.messageId === messageId);
    if (!same) {
      out.push(...closeText());
      text = {
        kind,
        messageId,
        nativeRef: messageId ?? localRef(kind === "assistant-text" ? "m" : "r"),
      };
      out.push({
        type: "item-updated",
        ...ref(),
        nativeRef: text.nativeRef,
        kind,
        status: "running",
        payload: { text: "" },
      });
    }
    if (delta && text)
      out.push({ type: "output-delta", ...ref(), nativeRef: text.nativeRef, text: delta });
    return out;
  };

  const toolUpdate = (update: Json, first: boolean): AdapterEvent[] => {
    const id = str(update.toolCallId);
    if (!id) return [];
    const known = tools.get(id);
    if (!known && !first && !str(update.title)) return [];
    const call: ToolCall = known ?? {
      title: "",
      kind: "other",
      name: "",
      status: "pending",
      content: [],
      locations: [],
    };
    // Updates carry only the fields that changed (spec, tool calls: updating).
    if (typeof update.title === "string") call.title = update.title;
    if (typeof update.kind === "string") call.kind = update.kind;
    if (typeof update.name === "string") call.name = update.name;
    if (typeof update.status === "string") call.status = update.status;
    if (Array.isArray(update.content)) call.content = list(update.content);
    if (Array.isArray(update.locations)) call.locations = list(update.locations);
    tools.set(id, call);
    const described = describe(call);
    return [
      ...closeText(),
      {
        type: "item-updated",
        ...ref(),
        nativeRef: id,
        ...(known ? {} : { kind: described.kind }),
        status: TOOL_STATUS[call.status] ?? "running",
        payload: described.payload,
      },
    ];
  };

  const endTurn = (out: AdapterEvent[]) => {
    turn = null;
    text = null;
    planned = false;
    tools.clear();
    return out;
  };

  return {
    beginTurn(r) {
      turn = r;
      text = null;
      planned = false;
      tools.clear();
    },
    get activeTurn() {
      return turn;
    },
    askDetail(toolCall) {
      const known = tools.get(str(toolCall.toolCallId));
      const call: ToolCall = {
        title: str(toolCall.title) || known?.title || "",
        kind: str(toolCall.kind) || known?.kind || "other",
        name: str(toolCall.name) || known?.name || "",
        status: "pending",
        content: Array.isArray(toolCall.content) ? list(toolCall.content) : (known?.content ?? []),
        locations: Array.isArray(toolCall.locations)
          ? list(toolCall.locations)
          : (known?.locations ?? []),
      };
      const { text: output, diffs } = toolContent(call);
      const path = str(call.locations[0]?.path) || str(diffs[0]?.path);
      const preview =
        diffs.length > 0 ? diffs.map(diffPreview).join("\n") : output ? capText(output, 8000) : "";
      return {
        // The title is the agent's own wording; the card also shows the kind and paths in full.
        prompt: call.title || "The agent asks for permission.",
        detail: {
          toolName: call.name || call.kind,
          ...(call.kind === "execute" && call.title ? { command: call.title } : {}),
          ...(path ? { path } : {}),
          ...(preview ? { preview } : {}),
        },
      };
    },
    update(update) {
      if (!turn) return [];
      switch (update.sessionUpdate) {
        case "agent_message_chunk":
          return chunk("assistant-text", update);
        case "agent_thought_chunk":
          return chunk("reasoning-summary", update);
        case "tool_call":
          return toolUpdate(update, true);
        case "tool_call_update":
          return toolUpdate(update, false);
        case "plan":
          planned = true;
          return [
            ...closeText(),
            {
              type: "item-updated",
              ...turn,
              nativeRef: `${turn.runId}:${turn.attempt}:plan`,
              kind: "todo-list",
              status: "running",
              payload: {
                entries: list(update.entries).map((e) => ({
                  text: str(e.content),
                  state: PLAN_STATE[str(e.status)] ?? "pending",
                })),
              },
            },
          ];
        case "usage_update":
          return typeof update.used === "number"
            ? [
                {
                  type: "usage-updated",
                  ...turn,
                  contextUsed: update.used,
                  contextWindow: typeof update.size === "number" ? update.size : null,
                },
              ]
            : [];
        default:
          // User echoes and replays, commands, modes, session info: nothing to show in the run.
          return [];
      }
    },
    end(stopReason) {
      const r = turn;
      if (!r) return [];
      const out = closeText();
      if (planned) {
        out.push({
          type: "item-updated",
          ...r,
          nativeRef: `${r.runId}:${r.attempt}:plan`,
          status: "done",
        });
      }
      const failure = stopReason === "end_turn" ? null : (STOPPED[stopReason] ?? null);
      if (failure) out.push({ type: "turn-updated", phase: "failed", ...r, failure });
      else out.push({ type: "turn-updated", phase: "ended", ...r });
      return endTurn(out);
    },
    fail(failure) {
      const r = turn;
      if (!r) return [];
      return endTurn([{ type: "turn-updated", phase: "failed", ...r, failure }]);
    },
  };
}
