import { z } from "zod/mini";

/** UTC epoch milliseconds. */
export const EpochMs = z.int().check(z.nonnegative());
export type EpochMs = z.infer<typeof EpochMs>;

export const RuntimeMode = z.enum(["supervised", "auto-edit", "full-access"]);
export type RuntimeMode = z.infer<typeof RuntimeMode>;

export const InteractionMode = z.enum(["normal", "plan"]);
export type InteractionMode = z.infer<typeof InteractionMode>;

export const ThreadStatus = z.enum(["idle", "running", "needs-input", "error"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

export const RunStatus = z.enum([
  "queued",
  "starting",
  "running",
  "waiting",
  "completed",
  "failed",
  "interrupted",
]);
export type RunStatus = z.infer<typeof RunStatus>;

/**
 * What a provider says a running turn is doing while it has nothing to show. `connecting`: the
 * turn's first request is out and the model has not answered yet. `compacting`: the agent is
 * summarizing its conversation to make room, before the first request or between two steps.
 */
export const RunStartup = z.enum(["connecting", "compacting"]);
export type RunStartup = z.infer<typeof RunStartup>;

export const terminalRunStatuses = [
  "completed",
  "failed",
  "interrupted",
] as const satisfies readonly RunStatus[];

/** `scheduled`: a scheduled task sent the message (M8). */
export const RunAuthor = z.enum(["user", "agent", "system", "scheduled"]);
export type RunAuthor = z.infer<typeof RunAuthor>;

export const ItemKind = z.enum([
  "assistant-text",
  "reasoning-summary",
  "command",
  "file-change",
  "tool-call",
  "web-search",
  "web-fetch",
  "plan",
  "todo-list",
  "subagent",
  "compaction",
  "notice",
  "usage",
  /** An HTML page the agent shows in the thread; its payload names the stored page. */
  "page",
  "unknown",
]);
export type ItemKind = z.infer<typeof ItemKind>;

export const ItemStatus = z.enum(["running", "done", "failed", "stopped"]);
export type ItemStatus = z.infer<typeof ItemStatus>;

export const AskKind = z.enum(["approval", "question", "auth"]);
export type AskKind = z.infer<typeof AskKind>;

export const AskStatus = z.enum(["open", "answered", "declined", "withdrawn", "dismissed"]);
export type AskStatus = z.infer<typeof AskStatus>;

export const Scope = z.enum(["read", "run", "files-write", "terminal", "admin"]);
export type Scope = z.infer<typeof Scope>;
