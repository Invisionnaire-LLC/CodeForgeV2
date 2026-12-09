import type { ItemView, RunId, RunView, ThreadId } from "@codeforge/contracts";
import { createIdGenerator, createManualScheduler } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import type { DecidableCommand } from "./commands.ts";
import type { Engine } from "./engine.ts";
import { createWatchdog } from "./watchdog.ts";

const runId = "run_1" as RunId;
const threadId = "thr_1" as ThreadId;

/** A running run as the watchdog reads it, and the commands the watchdog submits about it. */
function watched(run: Partial<RunView>, open: Partial<ItemView>[] = []) {
  const scheduler = createManualScheduler();
  const submitted: DecidableCommand[] = [];
  let onEvents: (events: readonly unknown[]) => void = () => {};
  const engine = {
    submit: (_id: unknown, command: DecidableCommand) => {
      submitted.push(command);
      return { status: "accepted" };
    },
    onEvents: (listener: typeof onEvents) => {
      onEvents = listener;
      return () => {};
    },
    onLive: () => () => {},
    read: {
      run: () => ({ id: runId, status: "running", stopRequestedAt: null, startup: null, ...run }),
      openItems: () => open,
    },
  } as unknown as Engine;
  const watchdog = createWatchdog({
    engine,
    scheduler,
    clock: scheduler.clock,
    ids: createIdGenerator(scheduler.clock),
    silenceMs: 90_000,
    toolSilenceMs: 600_000,
    checkEveryMs: 5_000,
  });
  onEvents([{ type: "run.started", runId, threadId, payload: {} }]);
  return { scheduler, submitted, stop: () => watchdog.stop() };
}

const silent = { type: "run.noResponse", payload: { runId, kind: "silent" } };

describe("the liveness watchdog", () => {
  it("reports a run that says nothing for the silence bound", () => {
    const w = watched({});
    w.scheduler.advance(85_000);
    expect(w.submitted).toEqual([]);
    w.scheduler.advance(10_000);
    expect(w.submitted[0]).toEqual(silent);
    w.stop();
  });

  it("waits the longer bound while a tool runs", () => {
    const w = watched({}, [{ kind: "command" }]);
    w.scheduler.advance(300_000);
    expect(w.submitted).toEqual([]);
    w.scheduler.advance(305_000);
    expect(w.submitted[0]).toEqual(silent);
    w.stop();
  });

  it("waits the longer bound while the agent compacts its conversation", () => {
    const w = watched({ startup: "compacting" });
    w.scheduler.advance(300_000);
    expect(w.submitted).toEqual([]);
    w.scheduler.advance(305_000);
    expect(w.submitted[0]).toEqual(silent);
    w.stop();
  });
});
