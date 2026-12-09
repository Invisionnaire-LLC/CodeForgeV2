import type { RunId, ThreadId } from "@codeforge/contracts";
import type { Cancel, Clock, IdGenerator, Scheduler } from "@codeforge/shared";
import type { Engine } from "./engine.ts";

export interface WatchdogOptions {
  engine: Engine;
  scheduler: Scheduler;
  clock: Clock;
  ids: IdGenerator;
  /** Silence that counts as "no response" while the agent is not running a tool. */
  silenceMs?: number;
  /** Silence allowed while a tool (command, edit, subagent) runs or the agent compacts. */
  toolSilenceMs?: number;
  /** How long a Stop may go unacknowledged before Force stop is offered. */
  stopAckMs?: number;
  checkEveryMs?: number;
}

export interface Watchdog {
  stop(): void;
}

const TOOL_KINDS = new Set([
  "command",
  "tool-call",
  "file-change",
  "subagent",
  "web-search",
  "web-fetch",
]);
const ACTIVE = new Set(["starting", "running", "waiting"]);

/**
 * "Running forever" is the most common failure in this kind of app (04). Every active run is
 * watched; real silence past a bound, or a Stop nobody acknowledged, adds a notice that offers
 * Force stop. Waiting on the user is not silence.
 */
export function createWatchdog(options: WatchdogOptions): Watchdog {
  const { engine, scheduler, clock, ids } = options;
  const silenceMs = options.silenceMs ?? 90_000;
  const toolSilenceMs = options.toolSilenceMs ?? 600_000;
  const stopAckMs = options.stopAckMs ?? 8_000;
  const checkEveryMs = options.checkEveryMs ?? 5_000;
  const lastProgress = new Map<RunId, number>();
  const runOfThread = new Map<ThreadId, RunId>();
  let cancel: Cancel | null = null;

  const touch = (runId: RunId, threadId: ThreadId) => {
    lastProgress.set(runId, clock.now());
    runOfThread.set(threadId, runId);
    cancel ??= scheduler.setTimeout(check, checkEveryMs);
  };

  function check() {
    cancel = null;
    const now = clock.now();
    for (const [runId, last] of lastProgress) {
      const run = engine.read.run(runId);
      if (!run || !ACTIVE.has(run.status)) {
        lastProgress.delete(runId);
        continue;
      }
      if (run.stopRequestedAt !== null) {
        if (now - run.stopRequestedAt >= stopAckMs) {
          engine.submit(ids.next("command"), {
            type: "run.noResponse",
            payload: { runId, kind: "stop-unacknowledged" },
          });
        }
        continue;
      }
      if (run.status === "waiting") {
        lastProgress.set(runId, now);
        continue;
      }
      // A compaction streams nothing until its summary is written, like a tool at work.
      const slow =
        run.startup === "compacting" ||
        engine.read.openItems(runId).some((i) => TOOL_KINDS.has(i.kind));
      if (now - last >= (slow ? toolSilenceMs : silenceMs)) {
        engine.submit(ids.next("command"), {
          type: "run.noResponse",
          payload: { runId, kind: "silent" },
        });
      }
    }
    if (lastProgress.size > 0) cancel = scheduler.setTimeout(check, checkEveryMs);
  }

  const offEvents = engine.onEvents((events) => {
    for (const e of events) {
      if (e.runId && e.threadId && e.type !== "item.opened" && e.type !== "run.stopRequested") {
        touch(e.runId, e.threadId);
      } else if (e.runId && e.threadId && e.type === "item.opened") {
        // A notice is not progress; any other new item is.
        const payload = e.payload as { item?: { kind?: string } };
        if (payload.item?.kind !== "notice") touch(e.runId, e.threadId);
      } else if (e.runId && e.threadId && e.type === "run.stopRequested") {
        if (!lastProgress.has(e.runId)) touch(e.runId, e.threadId);
      }
    }
  });
  const offLive = engine.onLive((delta) => {
    const runId = runOfThread.get(delta.threadId);
    if (runId && lastProgress.has(runId)) lastProgress.set(runId, clock.now());
  });

  return {
    stop() {
      cancel?.();
      cancel = null;
      offEvents();
      offLive();
    },
  };
}
