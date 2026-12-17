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
 * Force stop, and takes it back once the run goes on. Waiting on the user is not silence.
 */
export function createWatchdog(options: WatchdogOptions): Watchdog {
  const { engine, scheduler, clock, ids } = options;
  const silenceMs = options.silenceMs ?? 90_000;
  const toolSilenceMs = options.toolSilenceMs ?? 600_000;
  const stopAckMs = options.stopAckMs ?? 8_000;
  const checkEveryMs = options.checkEveryMs ?? 5_000;
  const lastProgress = new Map<RunId, number>();
  const runOfThread = new Map<ThreadId, RunId>();
  /** Runs reported as silent that have shown nothing since. */
  const reported = new Set<RunId>();
  let cancel: Cancel | null = null;

  const progress = (runId: RunId) => {
    lastProgress.set(runId, clock.now());
    if (reported.delete(runId)) {
      engine.submit(ids.next("command"), { type: "run.responding", payload: { runId } });
    }
  };

  const touch = (runId: RunId, threadId: ThreadId) => {
    progress(runId);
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
        reported.add(runId);
      }
    }
    if (lastProgress.size > 0) cancel = scheduler.setTimeout(check, checkEveryMs);
  }

  const offEvents = engine.onEvents((events) => {
    for (const e of events) {
      if (!e.runId || !e.threadId) continue;
      const payload = e.payload as { item?: { kind?: string }; state?: string };
      // A notice is not progress; any other new item is.
      if (e.type === "item.opened" && payload.item?.kind === "notice") continue;
      // Nor is what the user does: a Stop, or a message the agent has not read yet.
      const byUser =
        e.type === "run.stopRequested" ||
        (e.type === "message.steered" && payload.state === "pending");
      if (!byUser || !lastProgress.has(e.runId)) touch(e.runId, e.threadId);
    }
  });
  const offLive = engine.onLive((delta) => {
    const runId = runOfThread.get(delta.threadId);
    if (runId && lastProgress.has(runId)) progress(runId);
  });
  const offActivity = engine.onActivity((runId) => {
    if (lastProgress.has(runId)) progress(runId);
  });

  return {
    stop() {
      cancel?.();
      cancel = null;
      offEvents();
      offLive();
      offActivity();
    },
  };
}
