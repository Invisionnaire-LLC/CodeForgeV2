import type { ThreadId, ThreadStatus } from "@codeforge/contracts";
import type { ReadModel } from "./ports.ts";

/**
 * Derived thread status (03), computed by the server from projections and persisted. Clients never
 * derive it themselves.
 */
export function deriveThreadStatus(read: ReadModel, threadId: ThreadId): ThreadStatus {
  if (read.openAskCount(threadId) > 0) return "needs-input";
  if (read.activeRun(threadId)) return "running";
  // A paused queue waits for the user, so the thread is not running.
  if (read.nextQueuedRun(threadId) && !read.thread(threadId)?.queuePaused) return "running";
  if (read.lastRun(threadId)?.status === "failed") return "error";
  return "idle";
}
