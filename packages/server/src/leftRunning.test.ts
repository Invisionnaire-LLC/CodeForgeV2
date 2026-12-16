import type { RunId, ThreadId } from "@codeforge/contracts";
import type { AdapterEvent } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

type Item = Omit<Extract<AdapterEvent, { type: "item-updated" }>, "type" | "runId" | "attempt">;

/** A settled run whose subagent "a1" was left running. */
async function withOneLeft() {
  const h = await createHarness();
  const threadId = (await h.thread(await h.project())) as ThreadId;
  h.client({ type: "run.send", payload: { threadId, text: "go" } });
  await h.advance(150);
  const run = h.store.read.activeRun(threadId);
  if (!run) throw new Error("no run");
  const ref = { runId: run.id as RunId, attempt: run.attempt };
  const report = (...events: AdapterEvent[]) =>
    h.submit({ type: "adapter.report", payload: { ...ref, events } });
  const item = (e: Item) => report({ type: "item-updated", ...ref, ...e });
  item({ nativeRef: "a1", kind: "subagent", status: "running", payload: { label: "A" } });
  item({ nativeRef: "a1", status: "stopped", payload: { leftRunning: true, toolUses: 9 } });
  report({ type: "turn-updated", phase: "ended", ...ref });
  const row = (nativeRef = "a1") => h.store.read.itemByNativeRef(ref.runId, nativeRef);
  return { h, item, row, runId: ref.runId };
}

describe("a subagent left running when its turn ended (decision 357)", () => {
  it("goes on in its row until it ends, and then is final", async () => {
    const { h, item, row, runId } = await withOneLeft();
    expect(h.store.read.run(runId)?.status).toBe("completed");
    item({ nativeRef: "a1", status: "running", payload: { toolUses: 60 } });
    expect(row()).toMatchObject({
      status: "stopped",
      payload: { label: "A", leftRunning: true, toolUses: 60 },
    });
    item({ nativeRef: "s1", kind: "command", status: "done", parentNativeRef: "a1" });
    expect(row("s1")).toMatchObject({ status: "done", parentItemId: row()?.id });
    item({ nativeRef: "a1", status: "done", payload: { result: "Found it." } });
    expect(row()).toMatchObject({
      status: "done",
      payload: { leftRunning: false, toolUses: 60, result: "Found it." },
    });
    item({ nativeRef: "a1", status: "failed", payload: { toolUses: 1 } });
    expect(row()).toMatchObject({ status: "done", payload: { toolUses: 60 } });
    expect(h.store.read.run(runId)?.status).toBe("completed");
  });

  it("is all a settled run still takes, and nothing of it stays open", async () => {
    const { item, row } = await withOneLeft();
    item({ nativeRef: "x1", kind: "command", status: "done" });
    item({ nativeRef: "x2", kind: "command", status: "running", parentNativeRef: "a1" });
    expect(row("x1")).toBeNull();
    expect(row("x2")).toBeNull();
  });

  it("is cleared from the list only once it ended, and its card stays (decision 358)", async () => {
    const { h, item, row } = await withOneLeft();
    const threadId = row()?.threadId as ThreadId;
    const clear = () => h.client({ type: "thread.clearSubagents", payload: { threadId } });
    clear();
    expect(row()?.payload).not.toHaveProperty("cleared");
    item({ nativeRef: "a1", status: "failed", payload: { error: "No room" } });
    clear();
    expect(row()).toMatchObject({ status: "failed", payload: { cleared: true, error: "No room" } });
    const events = h.count("events");
    clear();
    expect(h.count("events")).toBe(events);
  });

  it("reads as ended once the server has restarted", async () => {
    const { h, row } = await withOneLeft();
    await h.crashAndRestart();
    expect(row()).toMatchObject({
      status: "stopped",
      payload: { leftRunning: false, endUnseen: true },
    });
  });
});
