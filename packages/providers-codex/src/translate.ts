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
    case "collabAgentToolCall":
    case "subAgentActivity":
      return { kind: "subagent", payload: { label: str(item.prompt) || str(item.agentPath) } };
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
  /** The diff of a file change, for its approval card. */
  fileChangePreview(itemId: string): string | undefined;
  /** The turn ends without a completion (process exit or a failed turn/start). */
  fail(failure: TurnFailure): AdapterEvent[];
  readonly activeTurn: TurnRef | null;
  readonly codexTurnId: string | null;
  setCodexTurnId(id: string): void;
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
  let usageAtStart: { input: number; output: number } | null = null;
  let usageNow: { input: number; output: number } | null = null;

  const endTurn = (out: AdapterEvent[]) => {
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

  return {
    beginTurn(ref) {
      turn = ref;
      codexTurnId = null;
      failure = null;
      items.clear();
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
    fileChangePreview: (itemId) => diffs.get(itemId),
    fail(f) {
      const ref = turn;
      if (!ref) return [];
      return endTurn([{ type: "turn-updated", phase: "failed", ...ref, failure: f }]);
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
