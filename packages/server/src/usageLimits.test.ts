import type { InstanceId, InstanceView, RunId, ThreadId } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;

let projects = 0;
async function limited(h: Harness, seconds = 60) {
  projects += 1;
  const projectId = await h.project(`/work/app-${projects}`);
  const threadId = await h.thread(projectId);
  const sent = h.send(threadId, `/limit ${seconds}`);
  if (sent.status !== "accepted") throw new Error("send rejected");
  const runId = sent.createdIds.find((id) => id.startsWith("run_")) as RunId;
  await h.settle();
  return { threadId, runId };
}

const run = (h: Harness, runId: RunId) => h.engine.read.run(runId);

const lastReply = (h: Harness, threadId: ThreadId) =>
  h.sqlite
    .prepare(
      "SELECT payload FROM items WHERE thread_id = ? AND kind = 'assistant-text' ORDER BY sequence DESC LIMIT 1",
    )
    .all(threadId)
    .map((r) => JSON.parse(String(r.payload)).text as string)[0];

const OTHER = "ins_01a24900-0000-7000-8000-00000000000b" as InstanceId;

describe("usage limits (S17, 05 rule 17)", () => {
  it("retries a limited run on another account at once, moving the thread (decision 264)", async () => {
    const base = await createHarness();
    const replay = base.engine.read.instance(REPLAY_INSTANCE_ID) as InstanceView;
    const h = await createHarness({
      extraInstances: [{ ...replay, id: OTHER, label: "Replay two", sortOrder: 9 }],
    });
    const { threadId, runId } = await limited(h, 600);
    expect(
      h.client({ type: "run.retry", payload: { runId, instanceId: REPLAY_INSTANCE_ID } }),
    ).toMatchObject({ status: "rejected", error: { code: "usage_limit" } });
    h.client({ type: "instance.setEnabled", payload: { instanceId: OTHER, enabled: false } });
    expect(h.client({ type: "run.retry", payload: { runId, instanceId: OTHER } })).toMatchObject({
      status: "rejected",
      error: { code: "instance_disabled" },
    });
    h.client({ type: "instance.setEnabled", payload: { instanceId: OTHER, enabled: true } });

    expect(h.client({ type: "run.retry", payload: { runId, instanceId: OTHER } }).status).toBe(
      "accepted",
    );
    expect(h.engine.read.thread(threadId)?.instanceId).toBe(OTHER);
    expect(run(h, runId)?.status).not.toBe("failed");
  });

  it("fails with the reset time, and nothing retries into the limit before it resets", async () => {
    const h = await createHarness();
    const start = h.scheduler.clock.now();
    const { threadId, runId } = await limited(h, 60);
    const failed = run(h, runId);
    expect(failed?.status).toBe("failed");
    expect(failed?.failure).toMatchObject({ code: "usage_limit" });
    const resetAt = failed?.failure?.resetAt ?? 0;
    expect(resetAt).toBeGreaterThanOrEqual(start + 60_000);
    expect(resetAt).toBeLessThan(start + 70_000);

    // The account's meter: an exhausted window and when it resets.
    expect(h.engine.read.instance(REPLAY_INSTANCE_ID)?.limits).toEqual([
      { id: "five_hour", windowMinutes: 300, usedPercent: 100, exceeded: true, resetAt },
    ]);

    // Retry is refused until the reset; no job retries it on its own.
    expect(h.client({ type: "run.retry", payload: { runId } })).toMatchObject({
      status: "rejected",
      error: { code: "usage_limit" },
    });
    await h.advance(70_000, 1000);
    expect(run(h, runId)?.status).toBe("failed");

    // After the reset, a retry goes through and the agent carries on.
    expect(h.client({ type: "run.retry", payload: { runId } }).status).toBe("accepted");
    await h.settle();
    expect(run(h, runId)?.status).toBe("completed");
    expect(lastReply(h, threadId)).toContain("The usage limit reset");
  });

  it("can wait for the reset and retry by itself, and the user can stop waiting", async () => {
    const h = await createHarness();
    const { threadId, runId } = await limited(h, 60);
    const resetAt = run(h, runId)?.failure?.resetAt ?? 0;

    expect(h.client({ type: "run.retryAtReset", payload: { runId } }).status).toBe("accepted");
    const retryAt = run(h, runId)?.retryAt ?? 0;
    expect(retryAt).toBeGreaterThan(resetAt);
    expect(retryAt - resetAt).toBeLessThanOrEqual(30_000);

    // The thread's own work is not held up behind the wait.
    expect(h.engine.read.activeRun(threadId)).toBeNull();

    await h.advance(retryAt - h.scheduler.clock.now() + 2000, 1000);
    await h.settle();
    expect(run(h, runId)).toMatchObject({ status: "completed", retryAt: null });
    expect(lastReply(h, threadId)).toContain("The usage limit reset");

    // Stop waiting: the schedule is cleared and the run stays failed.
    const second = await limited(h, 60);
    h.client({ type: "run.retryAtReset", payload: { runId: second.runId } });
    expect(run(h, second.runId)?.retryAt).not.toBeNull();
    expect(
      h.client({ type: "run.cancelRetryAtReset", payload: { runId: second.runId } }).status,
    ).toBe("accepted");
    expect(run(h, second.runId)?.retryAt).toBeNull();
    await h.advance(90_000, 1000);
    expect(run(h, second.runId)?.status).toBe("failed");
  });

  it("a scheduled retry survives a restart", async () => {
    const h = await createHarness();
    const { runId } = await limited(h, 30);
    h.client({ type: "run.retryAtReset", payload: { runId } });
    await h.crashAndRestart();
    await h.advance(60_000, 1000);
    await h.settle();
    expect(run(h, runId)?.status).toBe("completed");
  });

  it("only a usage-limited run with a reset time can wait", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const threadId = await h.thread(projectId);
    const sent = h.send(threadId, "/fail");
    const runId = (
      sent.status === "accepted" ? sent.createdIds.find((id) => id.startsWith("run_")) : ""
    ) as RunId;
    await h.settle();
    expect(h.client({ type: "run.retryAtReset", payload: { runId } })).toMatchObject({
      status: "rejected",
      error: { code: "run_not_retryable" },
    });
  });
});
