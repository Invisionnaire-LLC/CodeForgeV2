import { describe, expect, it } from "vitest";
import { runActivity, runBusy } from "./runActivity.ts";

const run = { status: "running", startup: null, stopRequestedAt: null } as const;
const claude = { provider: "Claude", working: false };

describe("what a live run says it is doing", () => {
  it("names the provider it is starting", () => {
    expect(runActivity({ ...run, status: "starting" }, claude)).toBe("Starting Claude");
    expect(runActivity({ ...run, status: "starting" }, { ...claude, provider: null })).toBe(
      "Starting",
    );
  });

  it("is connecting while the turn's first request has no answer", () => {
    expect(runActivity({ ...run, startup: "connecting" }, claude)).toBe("Connecting to Claude");
    expect(runActivity({ ...run, startup: "connecting" }, { ...claude, provider: null })).toBe(
      "Connecting",
    );
  });

  it("says the agent is compacting its conversation, at the start of a turn or in the middle", () => {
    expect(runActivity({ ...run, startup: "compacting" }, claude)).toBe(
      "Compacting the conversation",
    );
    expect(runActivity({ ...run, startup: "compacting" }, { ...claude, working: true })).toBe(
      "Compacting the conversation",
    );
  });

  it("is thinking while the agent runs with nothing in progress, and running otherwise", () => {
    expect(runActivity(run, claude)).toBe("Thinking");
    expect(runActivity(run, { ...claude, working: true })).toBe("Running");
  });

  it("a step left over from starting does not show on a run that is not running", () => {
    expect(runActivity({ ...run, status: "starting", startup: "connecting" }, claude)).toBe(
      "Starting Claude",
    );
    expect(runActivity({ ...run, status: "waiting", startup: "connecting" }, claude)).toBe(
      "Waiting",
    );
  });

  it("says a stop was asked for, whatever the run was doing", () => {
    expect(runActivity({ ...run, startup: "connecting", stopRequestedAt: 5 }, claude)).toBe(
      "Stopping",
    );
  });

  it("moves while the run works, and is still while it waits for the user", () => {
    expect(runBusy(run)).toBe(true);
    expect(runBusy({ ...run, status: "starting" })).toBe(true);
    expect(runBusy({ ...run, status: "waiting" })).toBe(false);
    expect(runBusy({ ...run, status: "waiting", stopRequestedAt: 5 })).toBe(true);
  });
});
