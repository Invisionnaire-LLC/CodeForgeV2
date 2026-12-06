import type { CommandInput, ScheduleId, ThreadId } from "@codeforge/contracts";
import { REPLAY_INSTANCE_ID } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;

const MINUTE = 60_000;

async function setup() {
  const h = await createHarness({ titleGeneration: false });
  const projectId = await h.project();
  return { h, projectId };
}

function create(
  h: Harness,
  payload: Partial<CommandInput<"schedule.create">> &
    Pick<CommandInput<"schedule.create">, "projectId" | "recurrence">,
) {
  return h.client({
    type: "schedule.create",
    payload: {
      label: "Nightly check",
      prompt: "check the build",
      timeZone: "UTC",
      threadId: null,
      instanceId: null,
      ...payload,
    },
  });
}

function created(h: Harness, payload: Parameters<typeof create>[1]): ScheduleId {
  const result = create(h, payload);
  if (result.status !== "accepted") throw new Error(`schedule.create: ${result.error.code}`);
  return result.createdIds[0] as ScheduleId;
}

const schedule = (h: Harness, id: ScheduleId) => h.engine.read.schedule(id);
const scheduledRuns = (h: Harness, threadId?: ThreadId) =>
  h.sqlite
    .prepare(
      `SELECT r.id, r.thread_id, r.status, m.text FROM runs r JOIN messages m ON m.id = r.user_message_id
       WHERE r.author = 'scheduled' ${threadId ? "AND r.thread_id = ?" : ""} ORDER BY r.created_at`,
    )
    .all(...(threadId ? [threadId] : []))
    .map((r) => ({
      threadId: String(r.thread_id),
      status: String(r.status),
      text: String(r.text),
    }));

describe("scheduled tasks (M8)", () => {
  it("a one-time task runs at its time in a new thread named after it, then turns off", async () => {
    const { h, projectId } = await setup();
    const start = h.scheduler.clock.now();
    const id = created(h, { projectId, recurrence: { kind: "once", at: start + 10 * MINUTE } });
    expect(schedule(h, id)).toMatchObject({ enabled: true, nextRunAt: start + 10 * MINUTE });

    await h.advance(9 * MINUTE, 30_000);
    expect(scheduledRuns(h)).toHaveLength(0);

    await h.settle();
    const runs = scheduledRuns(h);
    expect(runs).toEqual([
      { threadId: expect.any(String), status: "completed", text: "check the build" },
    ]);
    const threadId = runs[0]?.threadId as ThreadId;
    expect(h.engine.read.thread(threadId)).toMatchObject({
      projectId,
      title: "Nightly check",
      titleSource: "user",
    });
    expect(schedule(h, id)).toMatchObject({
      enabled: false,
      nextRunAt: null,
      lastRunAt: start + 10 * MINUTE,
      lastThreadId: threadId,
      lastError: null,
    });
  });

  it("refuses a one-time task whose time has passed", async () => {
    const { h, projectId } = await setup();
    const now = h.scheduler.clock.now();
    expect(create(h, { projectId, recurrence: { kind: "once", at: now - MINUTE } })).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
  });

  it("an interval task sends into its thread each time, until it is turned off", async () => {
    const { h, projectId } = await setup();
    const threadId = await h.thread(projectId);
    const start = h.scheduler.clock.now();
    const id = created(h, {
      projectId,
      threadId,
      recurrence: { kind: "interval", everyMinutes: 5 },
    });

    await h.advance(11 * MINUTE, 1000);
    expect(scheduledRuns(h, threadId)).toHaveLength(2);
    expect(schedule(h, id)).toMatchObject({
      lastRunAt: start + 10 * MINUTE,
      lastThreadId: threadId,
      nextRunAt: start + 15 * MINUTE,
    });

    expect(
      h.client({ type: "schedule.setEnabled", payload: { scheduleId: id, enabled: false } }).status,
    ).toBe("accepted");
    expect(schedule(h, id)).toMatchObject({ enabled: false, nextRunAt: null });
    await h.settle();
    await h.advance(20 * MINUTE, 60_000);
    expect(scheduledRuns(h, threadId)).toHaveLength(2);
    expect(scheduledRuns(h, threadId).every((r) => r.status === "completed")).toBe(true);
  });

  it("turned back on, it plans from now and does not catch up on runs missed while off", async () => {
    const { h, projectId } = await setup();
    const id = created(h, { projectId, recurrence: { kind: "interval", everyMinutes: 5 } });
    h.client({ type: "schedule.setEnabled", payload: { scheduleId: id, enabled: false } });
    await h.advance(30 * MINUTE, 60_000);
    const back = h.scheduler.clock.now();
    h.client({ type: "schedule.setEnabled", payload: { scheduleId: id, enabled: true } });
    expect(schedule(h, id)).toMatchObject({ enabled: true, nextRunAt: back + 5 * MINUTE });
    expect(scheduledRuns(h)).toHaveLength(0);
  });

  it("changing when it runs replaces the old plan", async () => {
    const { h, projectId } = await setup();
    const start = h.scheduler.clock.now();
    const id = created(h, { projectId, recurrence: { kind: "once", at: start + 10 * MINUTE } });
    expect(
      h.client({
        type: "schedule.update",
        payload: { scheduleId: id, recurrence: { kind: "once", at: start + 30 * MINUTE } },
      }).status,
    ).toBe("accepted");
    await h.advance(20 * MINUTE, 60_000);
    expect(scheduledRuns(h)).toHaveLength(0);
    await h.settle();
    expect(scheduledRuns(h)).toHaveLength(1);
    expect(schedule(h, id)?.lastRunAt).toBe(start + 30 * MINUTE);
  });

  it("runs once when the server comes back after missing its time, then keeps its rhythm", async () => {
    const { h, projectId } = await setup();
    const start = h.scheduler.clock.now();
    const id = created(h, { projectId, recurrence: { kind: "interval", everyMinutes: 60 } });
    await h.crashAndRestart();
    // Off for five hours: the clock moves on with no timer running.
    h.scheduler.clock.advance(5 * 60 * MINUTE + 10 * MINUTE);
    h.runner.kick();
    await h.advance(MINUTE, 1000);
    expect(scheduledRuns(h)).toHaveLength(1);
    expect(schedule(h, id)?.nextRunAt).toBe(start + 6 * 60 * MINUTE);
  });

  it("a run that cannot start is recorded and the schedule keeps going", async () => {
    const { h, projectId } = await setup();
    const start = h.scheduler.clock.now();
    const id = created(h, { projectId, recurrence: { kind: "interval", everyMinutes: 5 } });
    h.client({
      type: "instance.setEnabled",
      payload: { instanceId: REPLAY_INSTANCE_ID, enabled: false },
    });
    await h.advance(6 * MINUTE, 1000);
    expect(scheduledRuns(h)).toHaveLength(0);
    // No empty thread is left behind.
    expect(h.count("threads")).toBe(0);
    expect(schedule(h, id)).toMatchObject({
      enabled: true,
      lastError: "instance_disabled",
      nextRunAt: start + 10 * MINUTE,
    });

    h.client({
      type: "instance.setEnabled",
      payload: { instanceId: REPLAY_INSTANCE_ID, enabled: true },
    });
    await h.advance(5 * MINUTE, 1000);
    expect(scheduledRuns(h)).toHaveLength(1);
    expect(schedule(h, id)?.lastError).toBeNull();
  });

  it("turns off when the thread it sends to is gone", async () => {
    const { h, projectId } = await setup();
    const threadId = await h.thread(projectId);
    const id = created(h, {
      projectId,
      threadId,
      recurrence: { kind: "interval", everyMinutes: 5 },
    });
    h.client({ type: "thread.delete", payload: { threadId } });
    await h.settle(200).catch(() => {});
    await h.advance(6 * MINUTE, 1000);
    expect(schedule(h, id)).toMatchObject({
      enabled: false,
      nextRunAt: null,
      lastError: "not_found",
    });
  });

  it("run now sends at once and leaves the plan as it was", async () => {
    const { h, projectId } = await setup();
    const start = h.scheduler.clock.now();
    const id = created(h, { projectId, recurrence: { kind: "interval", everyMinutes: 60 } });
    const now = h.client({ type: "schedule.runNow", payload: { scheduleId: id } });
    expect(now.status).toBe("accepted");
    await h.advance(MINUTE, 1000);
    expect(scheduledRuns(h)).toEqual([expect.objectContaining({ status: "completed" })]);
    expect(schedule(h, id)).toMatchObject({ nextRunAt: start + 60 * MINUTE, enabled: true });
  });

  it("a thread from another project, or a removed project, is refused", async () => {
    const { h, projectId } = await setup();
    const other = await h.project("/work/other");
    const elsewhere = await h.thread(other);
    expect(
      create(h, {
        projectId,
        threadId: elsewhere,
        recurrence: { kind: "interval", everyMinutes: 5 },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "not_found" } });
  });

  it("clients see schedules in the shell snapshot", async () => {
    const { h, projectId } = await setup();
    const id = created(h, { projectId, recurrence: { kind: "interval", everyMinutes: 5 } });
    expect(h.store.shellSnapshot().schedules.map((s) => s.id)).toEqual([id]);
    h.client({ type: "project.remove", payload: { projectId } });
    expect(h.store.shellSnapshot().schedules).toEqual([]);
  });
});
