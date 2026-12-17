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
  let onActivity: (runId: RunId) => void = () => {};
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
    onActivity: (listener: typeof onActivity) => {
      onActivity = listener;
      return () => {};
    },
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
  return {
    scheduler,
    submitted,
    event: (type: string, payload: unknown = {}) => onEvents([{ type, runId, threadId, payload }]),
    activity: () => onActivity(runId),
    stop: () => watchdog.stop(),
  };
}

const responding = { type: "run.responding", payload: { runId } };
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

  it("takes work that shows nothing yet, such as a tool call being written, as progress", () => {
    const w = watched({});
    for (let i = 0; i < 10; i += 1) {
      w.scheduler.advance(60_000);
      w.activity();
    }
    expect(w.submitted).toEqual([]);
    w.scheduler.advance(95_000);
    expect(w.submitted[0]).toEqual(silent);
    w.stop();
  });

  it("says once that a run it reported is responding again", () => {
    const w = watched({});
    w.scheduler.advance(90_000);
    expect(w.submitted).toEqual([silent]);
    w.activity();
    w.activity();
    w.event("item.updated");
    expect(w.submitted).toEqual([silent, responding]);
    w.stop();
  });

  it("does not take the user's own message for an answer", () => {
    const w = watched({});
    w.scheduler.advance(90_000);
    w.event("message.steered", { state: "pending" });
    expect(w.submitted).toEqual([silent]);
    w.event("message.steered", { state: "delivered" });
    expect(w.submitted).toEqual([silent, responding]);
    w.stop();
  });
});
