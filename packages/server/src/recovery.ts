import type { ThreadId } from "@codeforge/contracts";
import type { Engine } from "@codeforge/core";
import type { IdGenerator } from "@codeforge/shared";
import type { Store } from "./db/store.ts";

/** Job types bound to a live provider process: after a crash they are retired, never replayed. */
const PROCESS_BOUND_JOBS = ["turn-interrupt", "turn-steer", "ask-respond", "mode-apply"] as const;

/**
 * Recovery on boot (04), after survivors are reaped. Running jobs return to pending unless they
 * were bound to a provider process (retired). Every begun run lost its process: it continues by
 * resuming (if the provider can, within the cap) or ends `process_lost`. Queued work behind it
 * waits for the user. Nothing here answers an ask.
 */
export function recover(store: Store, engine: Engine, ids: IdGenerator) {
  const jobs = store.recoverJobs(PROCESS_BOUND_JOBS);
  const lost = store.unsettledStartedRuns();
  const threads = new Set<ThreadId>();
  for (const run of lost) {
    threads.add(run.threadId);
    engine.submit(ids.next("command"), {
      type: "run.lost",
      payload: {
        runId: run.id,
        failure: { code: "process_lost", message: "The server restarted during this run." },
      },
    });
  }
  for (const threadId of threads) {
    engine.submit(ids.next("command"), {
      type: "thread.pauseQueue",
      payload: { threadId, reason: "recovery" },
    });
  }
  // Subagents left running ended with their process, or before it; how is not known.
  for (const { runId, attempt, nativeRef } of store.leftRunning()) {
    const payload = { endUnseen: true };
    engine.submit(ids.next("command"), {
      type: "adapter.report",
      payload: {
        runId,
        attempt,
        events: [{ type: "item-updated", runId, attempt, nativeRef, status: "stopped", payload }],
      },
    });
  }
  return { ...jobs, runs: lost.length };
}
