import type { RunId, ThreadId } from "@codeforge/contracts";
import { createReplayAdapter, type ProviderAdapter, RECOVERY_CAP } from "@codeforge/core";
import type { ManualScheduler } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;

const runsOf = (h: Harness, threadId: ThreadId) =>
  h.sqlite
    .prepare(
      "SELECT id, ordinal, status, attempt, recoveries FROM runs WHERE thread_id = ? ORDER BY created_at, ordinal",
    )
    .all(threadId)
    .map((r) => ({
      id: String(r.id) as RunId,
      ordinal: Number(r.ordinal),
      status: String(r.status),
      attempt: Number(r.attempt),
      recoveries: Number(r.recoveries),
    }));

const itemsOf = (h: Harness, runId: RunId) =>
  h.sqlite
    .prepare("SELECT kind, status, payload FROM items WHERE run_id = ? ORDER BY sequence")
    .all(runId)
    .map((r) => ({
      kind: String(r.kind),
      status: String(r.status),
      payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
    }));

const noStuckRuns = (h: Harness) =>
  expect(
    h.sqlite
      .prepare("SELECT COUNT(*) AS c FROM runs WHERE status IN ('starting','running','waiting')")
      .get()?.c,
  ).toBe(0);

/** Advance until the thread's active run is streaming text. */
async function streaming(h: Harness, threadId: ThreadId) {
  for (let i = 0; i < 100; i += 1) {
    const active = h.store.read.activeRun(threadId);
    if (active?.status === "running" && h.live.some((d) => d.threadId === threadId)) return;
    await h.advance(20);
  }
  throw new Error("run never started streaming");
}

/** The replay provider without resume, as a provider that cannot continue a conversation. */
const noResume = (scheduler: ManualScheduler): ProviderAdapter => {
  const replay = createReplayAdapter({ scheduler, startDelayMs: 100, chunkDelayMs: 20 });
  return { ...replay, capabilities: { ...replay.capabilities, resume: false } };
};

describe("S20 — the server dies mid-turn", () => {
  it("a resumable run continues after the restart and completes", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;

    const recovered = await h.crashAndRestart();
    expect(recovered.runs).toBe(1);
    await h.settle();

    const run = h.store.read.run(runId);
    expect(run).toMatchObject({ status: "completed", recoveries: 1, attempt: 2 });
    const items = itemsOf(h, runId);
    expect(items.find((i) => i.kind === "notice")?.payload.textKey).toBe("notice.continuing");
    expect(items.filter((i) => i.kind === "assistant-text").map((i) => i.status)).toEqual([
      "failed",
      "done",
    ]);
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
    noStuckRuns(h);
  });

  it("two threads streaming at the crash both recover", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const a = await h.thread(projectId);
    const b = await h.thread(projectId);
    h.send(a, "/slow");
    h.send(b, "/slow");
    await streaming(h, a);
    await h.crashAndRestart();
    await h.settle();
    expect(h.store.read.lastRun(a)?.status).toBe("completed");
    expect(h.store.read.lastRun(b)?.status).toBe("completed");
    noStuckRuns(h);
  });

  it("a provider that cannot resume ends the run process_lost, with retry offered", async () => {
    const h = await createHarness({ adapter: noResume });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    await h.crashAndRestart();
    await h.settle();
    expect(h.store.read.run(runId)).toMatchObject({
      status: "failed",
      failure: { code: "process_lost" },
    });
    const notice = itemsOf(h, runId).find((i) => i.kind === "notice");
    expect(notice?.payload.action).toBe("retry");
    expect(h.store.read.thread(threadId)?.status).toBe("error");
    noStuckRuns(h);
  });

  it("a queued message behind the lost run waits until the user resumes the queue", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    h.send(threadId, "queued while running");
    await streaming(h, threadId);
    await h.crashAndRestart();
    await h.settle();
    const [first, second] = runsOf(h, threadId);
    expect(first?.status).toBe("completed");
    expect(second?.status).toBe("queued");
    expect(h.store.read.thread(threadId)).toMatchObject({ queuePaused: true, status: "idle" });

    h.client({ type: "run.resumeQueue", payload: { threadId } });
    await h.settle();
    expect(runsOf(h, threadId).map((r) => r.status)).toEqual(["completed", "completed"]);
    expect(h.store.read.thread(threadId)?.queuePaused).toBe(false);
  });
});

describe("S20 — a startup step does not outlive its attempt", () => {
  it("a run that was connecting when the server died starts its next attempt without the step", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const run = h.store.read.lastRun(threadId);
    if (!run) throw new Error("no run");
    h.submit({
      type: "adapter.report",
      payload: {
        runId: run.id,
        attempt: run.attempt,
        events: [
          { type: "startup-updated", startup: "connecting", runId: run.id, attempt: run.attempt },
        ],
      },
    });
    expect(h.store.read.run(run.id)?.startup).toBe("connecting");

    await h.crashAndRestart();
    await h.settle();

    expect(h.store.read.run(run.id)).toMatchObject({ attempt: 2, startup: null });
  });
});

describe("S20b — crash loop", () => {
  it("stops continuing after the cap; the run fails and the thread stays usable", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;

    // Every restart dies again before the continuation finishes.
    for (let i = 0; i <= RECOVERY_CAP; i += 1) {
      await h.crashAndRestart();
      await h.advance(200);
    }
    await h.settle();
    const run = h.store.read.run(runId);
    expect(run?.status).toBe("failed");
    expect(run?.recoveries).toBe(RECOVERY_CAP);
    expect(itemsOf(h, runId).some((i) => i.payload.textKey === "notice.recoveryCapReached")).toBe(
      true,
    );

    h.send(threadId, "still works?");
    await h.settle();
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    noStuckRuns(h);
  });

  it("a run waiting on an approval is never continued, and the approval is never answered", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const [ask] = h.store.read.openAsks(runId);
    await h.crashAndRestart();
    await h.settle();
    expect(h.store.read.run(runId)).toMatchObject({ status: "failed", recoveries: 0 });
    expect(h.store.read.ask(ask?.id as never)).toMatchObject({ status: "dismissed", answer: null });
    noStuckRuns(h);
  });

  it("retires jobs bound to the lost process instead of replaying them", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    h.sqlite
      .prepare(
        "INSERT INTO jobs (id, thread_id, type, payload, status, attempts, next_run_at, created_at) VALUES ('job_x', ?, 'ask-respond', ?, 'running', 1, 0, 0)",
      )
      .run(threadId, JSON.stringify({ askId: "ask_x", runId }));
    const recovered = await h.crashAndRestart();
    expect(recovered.retired).toBe(1);
    expect(h.sqlite.prepare("SELECT status FROM jobs WHERE id = 'job_x'").get()?.status).toBe(
      "retired",
    );
  });
});

describe("S21 — the agent process dies", () => {
  it("a notice explains it and the run continues", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const thread = h.store.read.thread(threadId);
    await h.sessions.get(thread?.instanceId as never, threadId)?.kill();
    await h.settle();
    expect(h.store.read.run(runId)).toMatchObject({ status: "completed", recoveries: 1 });
    expect(itemsOf(h, runId).some((i) => i.kind === "notice")).toBe(true);
    noStuckRuns(h);
  });
});

describe("S11 — queue while busy", () => {
  it("queues in order, cancel returns the text, the other runs after the first settles", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "first");
    const second = h.send(threadId, "second");
    h.send(threadId, "third");
    const secondId = (second.status === "accepted" ? second.createdIds[0] : "") as RunId;
    const before = h.events.length;
    expect(h.client({ type: "run.cancelQueued", payload: { runId: secondId } }).status).toBe(
      "accepted",
    );
    const dequeued = h.events.slice(before).find((e) => e.type === "run.dequeued");
    expect(dequeued?.payload).toMatchObject({ text: "second" });
    expect(h.store.read.run(secondId)).toBeNull();

    await h.settle();
    expect(runsOf(h, threadId).map((r) => r.status)).toEqual(["completed", "completed"]);
  });

  it("a started run cannot be cancelled from the queue", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    const first = h.send(threadId, "first");
    const runId = (first.status === "accepted" ? first.createdIds[0] : "") as RunId;
    await h.advance(20);
    expect(h.client({ type: "run.cancelQueued", payload: { runId } })).toMatchObject({
      status: "rejected",
      error: { code: "run_not_queued" },
    });
  });

  it("Stop pauses the queue; nothing starts until resume or a new message", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    h.send(threadId, "queued");
    await streaming(h, threadId);
    const [running] = runsOf(h, threadId);
    h.client({
      type: "run.interrupt",
      payload: { threadId, runId: running?.id as RunId, force: false },
    });
    await h.settle();
    expect(runsOf(h, threadId).map((r) => r.status)).toEqual(["interrupted", "queued"]);
    expect(h.store.read.thread(threadId)?.queuePaused).toBe(true);

    // A new message resumes the queue: the earlier queued one runs first.
    h.send(threadId, "new");
    await h.settle();
    expect(runsOf(h, threadId).map((r) => r.status)).toEqual([
      "interrupted",
      "completed",
      "completed",
    ]);
    expect(h.store.read.thread(threadId)?.queuePaused).toBe(false);
  });
});

describe("S12 — steer", () => {
  it("is pending until the agent reads it, then delivered", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const steer = h.client({
      type: "run.steer",
      payload: { threadId, runId, text: "also add tests", attachmentIds: [] },
    });
    const messageId = (steer.status === "accepted" ? steer.createdIds[0] : "") as never;
    expect(h.store.read.message(messageId)?.steer).toBe("pending");
    await h.settle();
    expect(h.store.read.message(messageId)?.steer).toBe("delivered");
    expect(runsOf(h, threadId)).toHaveLength(1);
  });

  it("goes back into the queue at its original position when the turn ends first", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "short");
    await streaming(h, threadId);
    // Let the turn end before the agent gets to the steer.
    await h.advance(300);
    const runId = runsOf(h, threadId)[0]?.id as RunId;
    expect(h.store.read.run(runId)?.status).toBe("running");
    const steer = h.client({
      type: "run.steer",
      payload: { threadId, runId, text: "one more thing", attachmentIds: [] },
    });
    const messageId = (steer.status === "accepted" ? steer.createdIds[0] : "") as never;
    h.send(threadId, "sent after the steer");
    // End the turn now: the steer is still unread.
    await h.advance(40, 20);
    await h.settle();

    const message = h.store.read.message(messageId);
    const runs = runsOf(h, threadId);
    if (message?.steer === "delivered") return; // read in time; the other test covers delivery
    expect(message?.steer).toBe("requeued");
    // The steer runs before the message sent after it.
    const requeued = runs.find((r) => r.id === message?.runId);
    const later = runs.find((r) => r.id !== runId && r.id !== requeued?.id);
    expect(requeued?.status).toBe("completed");
    expect(later?.status).toBe("completed");
    const startOf = (id: RunId | undefined) =>
      Number(
        h.sqlite.prepare("SELECT started_at FROM runs WHERE id = ?").get(id ?? "")?.started_at,
      );
    expect(startOf(requeued?.id)).toBeLessThan(startOf(later?.id));
  });

  it("takes a queued message into the running turn, and its text stays out of the composer", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const queued = h.send(threadId, "before you continue");
    h.send(threadId, "and later this");
    const queuedId = (queued.status === "accepted" ? queued.createdIds[0] : "") as RunId;
    const messageId = h.store.read.run(queuedId)?.userMessageId as never;
    const before = h.events.length;
    expect(h.client({ type: "run.steerQueued", payload: { runId: queuedId } }).status).toBe(
      "accepted",
    );
    const dequeued = h.events.slice(before).find((e) => e.type === "run.dequeued");
    expect(dequeued?.payload).toMatchObject({ steered: true });
    expect(h.store.read.run(queuedId)).toBeNull();
    expect(h.store.read.message(messageId)).toMatchObject({
      runId,
      steer: "pending",
      text: "before you continue",
    });
    await h.settle();
    expect(h.store.read.message(messageId)?.steer).toBe("delivered");
    // The other queued message still waited its turn.
    expect(runsOf(h, threadId).map((r) => r.status)).toEqual(["completed", "completed"]);
  });

  it("a slash command, a started run and a stopping run are not steered", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const steerQueued = (id: RunId) =>
      h.client({ type: "run.steerQueued", payload: { runId: id } });
    expect(steerQueued(runId)).toMatchObject({ error: { code: "run_not_queued" } });
    h.client({
      type: "run.steer",
      payload: { threadId, runId, text: "/compact", attachmentIds: [] },
    });
    const command = h.store.read.lastRun(threadId);
    expect(command?.status).toBe("queued");
    expect(steerQueued(command?.id as RunId)).toMatchObject({
      error: { code: "capability_unsupported" },
    });
    const plain = h.send(threadId, "plain");
    h.client({ type: "run.interrupt", payload: { threadId, runId, force: false } });
    expect(
      steerQueued((plain.status === "accepted" ? plain.createdIds[0] : "") as RunId),
    ).toMatchObject({ error: { code: "run_not_active" } });
    await h.settle();
  });

  it("is refused on a provider that cannot steer", async () => {
    const h = await createHarness({
      adapter: (scheduler) => {
        const replay = createReplayAdapter({ scheduler });
        return { ...replay, capabilities: { ...replay.capabilities, steer: false } };
      },
    });
    const threadId = await h.thread(await h.project());
    const sent = h.send(threadId, "hi");
    const runId = (sent.status === "accepted" ? sent.createdIds[0] : "") as RunId;
    expect(
      h.client({ type: "run.steer", payload: { threadId, runId, text: "x", attachmentIds: [] } }),
    ).toMatchObject({
      error: { code: "capability_unsupported" },
    });
  });
});

describe("S13 — interrupt early", () => {
  it("waits for the provider's turn-started signal, then the run ends interrupted", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    const sent = h.send(threadId, "/slow");
    const runId = (sent.status === "accepted" ? sent.createdIds[0] : "") as RunId;
    await h.advance(20);
    expect(h.store.read.run(runId)?.status).toBe("starting");
    h.client({ type: "run.interrupt", payload: { threadId, runId, force: false } });
    await h.settle();
    expect(h.store.read.run(runId)?.status).toBe("interrupted");
    expect(h.store.read.openItems(runId)).toEqual([]);

    h.send(threadId, "next one works");
    await h.settle();
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
  });
});

describe("S13b — unresponsive provider", () => {
  it("offers Force stop after an ignored Stop; force stop ends it and the next send works", async () => {
    const h = await createHarness({
      watchdog: { silenceMs: 60_000, stopAckMs: 1000, checkEveryMs: 200 },
    });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/hang");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    h.client({ type: "run.interrupt", payload: { threadId, runId, force: false } });
    await h.advance(1500);
    expect(h.store.read.run(runId)?.status).toBe("running");
    const notice = itemsOf(h, runId).find((i) => i.kind === "notice");
    expect(notice?.payload).toMatchObject({ code: "stop_unacknowledged", action: "force-stop" });

    h.client({ type: "run.interrupt", payload: { threadId, runId, force: true } });
    await h.advance(100);
    expect(h.store.read.run(runId)?.status).toBe("interrupted");
    expect(h.store.read.openItems(runId)).toEqual([]);

    h.send(threadId, "fresh session");
    await h.advance(3000);
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
  });

  it("silence past the bound adds a no-response notice", async () => {
    const h = await createHarness({
      watchdog: { silenceMs: 2000, stopAckMs: 1000, checkEveryMs: 200 },
    });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/hang");
    await streaming(h, threadId);
    await h.advance(3000);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const notices = itemsOf(h, runId).filter((i) => i.kind === "notice");
    expect(notices).toHaveLength(1);
    expect(notices[0]?.payload).toMatchObject({ code: "no_response", action: "force-stop" });
  });

  it("clears the no-response notice when the agent resumes, and adds one if it stops again", async () => {
    const h = await createHarness({
      watchdog: { silenceMs: 2000, stopAckMs: 1000, checkEveryMs: 200 },
    });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/hang");
    await streaming(h, threadId);
    await h.advance(3000);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    const cleared = () =>
      itemsOf(h, runId)
        .filter((i) => i.kind === "notice")
        .map((i) => i.payload.cleared === true);
    expect(cleared()).toEqual([false]);

    h.engine.publishActivity(runId);
    expect(cleared()).toEqual([true]);
    await h.advance(1500);
    expect(cleared()).toEqual([true]);
    await h.advance(1500);
    expect(cleared()).toEqual([true, false]);
  });
});

describe("retry and shutdown", () => {
  it("retries a failed run as a new attempt of the same run", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/fail");
    await h.settle();
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    expect(h.store.read.run(runId)?.status).toBe("failed");
    expect(h.client({ type: "run.retry", payload: { runId } }).status).toBe("accepted");
    await h.settle();
    // /fail fails again, but as attempt 2 of the same run.
    expect(h.store.read.run(runId)).toMatchObject({ attempt: 2, status: "failed" });
    expect(runsOf(h, threadId)).toHaveLength(1);
  });

  it("graceful shutdown settles a live run as interrupted", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await streaming(h, threadId);
    const runId = h.store.read.lastRun(threadId)?.id as RunId;
    h.submit({ type: "run.abandon", payload: { runId, reason: "shutdown" } });
    expect(h.store.read.run(runId)?.status).toBe("interrupted");
    expect(h.store.read.openItems(runId)).toEqual([]);
  });
});
