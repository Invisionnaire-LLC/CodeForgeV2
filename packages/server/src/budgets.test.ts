import type { ItemId, ProjectId, RunId, ThreadId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

/**
 * First performance budgets (spec 12). Ceilings sit well above the measured numbers recorded in
 * notes/budgets.md, so CI fails on a real regression rather than on noise.
 */
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
const report: Record<string, number> = {};

describe("budgets", () => {
  it("shell snapshot for 50 projects and 500 threads", async () => {
    const h = await createHarness();
    for (let p = 0; p < 50; p += 1) {
      const projectId: ProjectId = await h.project(`/work/project-${p}`);
      for (let t = 0; t < 10; t += 1) {
        h.client({ type: "thread.create", payload: { projectId, title: `Thread ${p}-${t}` } });
      }
    }
    const snap = h.store.shellSnapshot();
    expect(snap.threads).toHaveLength(500);
    report.shellSnapshotBytes = bytes(snap);
    expect(report.shellSnapshotBytes).toBeLessThan(400_000);
  });

  it("bytes per streamed delta on the wire", () => {
    const message = {
      type: "live" as const,
      subscriptionId: "thread:thr_0190b3a5-7c1e-7abc-8def-000000000001",
      itemId: "itm_0190b3a5-7c1e-7abc-8def-000000000002" as ItemId,
      offset: 12_345,
      text: "a typical two-word ",
    };
    report.liveDeltaOverheadBytes = bytes(message) - bytes(message.text);
    expect(report.liveDeltaOverheadBytes).toBeLessThan(200);
  });

  it("thread snapshot for a 5,000-item thread stays bounded", async () => {
    const h = await createHarness();
    const threadId: ThreadId = await h.thread(await h.project());
    // 50 runs × 100 items, written the way adapter reports write them.
    for (let r = 0; r < 50; r += 1) {
      const sent = h.send(threadId, `run ${r}`);
      const runId = (sent.status === "accepted" ? sent.createdIds[0] : "") as RunId;
      h.submit({ type: "run.begin", payload: { runId } });
      const run = h.store.read.run(runId);
      h.submit({
        type: "adapter.report",
        payload: {
          runId,
          attempt: run?.attempt ?? 1,
          events: [
            { type: "turn-updated", phase: "started", runId, attempt: run?.attempt ?? 1 },
            ...Array.from({ length: 100 }, (_, i) => ({
              type: "item-updated" as const,
              runId,
              attempt: run?.attempt ?? 1,
              nativeRef: `i${i}`,
              kind: "assistant-text" as const,
              status: "done" as const,
              payload: {
                text: "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(4),
              },
            })),
            { type: "turn-updated", phase: "ended", runId, attempt: run?.attempt ?? 1 },
          ],
        },
      });
    }
    const snap = h.store.threadSnapshot(threadId);
    expect(snap?.data.items.length).toBeLessThanOrEqual(2000);
    expect(snap?.data.hasOlder).toBe(true);
    report.threadSnapshotBytes = bytes(snap?.data);
    expect(report.threadSnapshotBytes).toBeLessThan(2_500_000);
  });

  it("commit latency p95 under a heavy stream", async () => {
    const h = await createHarness();
    const threadId: ThreadId = await h.thread(await h.project());
    const sent = h.send(threadId, "stream");
    const runId = (sent.status === "accepted" ? sent.createdIds[0] : "") as RunId;
    h.submit({ type: "run.begin", payload: { runId } });
    const attempt = h.store.read.run(runId)?.attempt ?? 1;
    h.submit({
      type: "adapter.report",
      payload: {
        runId,
        attempt,
        events: [
          { type: "turn-updated", phase: "started", runId, attempt },
          {
            type: "item-updated",
            runId,
            attempt,
            nativeRef: "t",
            kind: "assistant-text",
            status: "running",
            payload: { text: "" },
          },
        ],
      },
    });
    // 1,000 coalesced text updates of a growing ~40 KB reply, as the batch committer sends them.
    const timings: number[] = [];
    let text = "";
    for (let i = 0; i < 1000; i += 1) {
      text += "word word word word word word word word ";
      const start = performance.now();
      h.submit({
        type: "adapter.report",
        payload: {
          runId,
          attempt,
          events: [
            {
              type: "item-updated",
              runId,
              attempt,
              nativeRef: "t",
              status: "running",
              payload: { text },
            },
          ],
        },
      });
      timings.push(performance.now() - start);
    }
    timings.sort((a, b) => a - b);
    report.commitP95Ms = Number((timings[Math.floor(timings.length * 0.95)] ?? 0).toFixed(3));
    report.commitP50Ms = Number((timings[Math.floor(timings.length * 0.5)] ?? 0).toFixed(3));
    expect(report.commitP95Ms).toBeLessThan(20);
    // Numbers for notes/budgets.md.
    // biome-ignore lint/suspicious/noConsole: prints the measured numbers for notes/budgets.md
    console.info("budgets", JSON.stringify(report));
  });
});
