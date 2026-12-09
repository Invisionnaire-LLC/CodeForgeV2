import type {
  CommandPayload,
  ErrorCode,
  ProjectId,
  RunId,
  ScheduleView,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { NewJob, ReadModel } from "../ports.ts";
import { nextRunAfter } from "../schedule.ts";
import { decideRunSend } from "./run.ts";
import { decideThreadCreate } from "./thread.ts";

/**
 * Scheduled tasks (M8): a prompt sent on a schedule, into one thread or a new thread each time.
 * Each planned run is a job due at that time; the job carries the time it was planned for, so a
 * schedule that changed since simply drops it (as for a usage-limit retry, 05 rule 17).
 */

const scope = (projectId: ProjectId) => ({ projectId });

function dueJob(schedule: Pick<ScheduleView, "id">, at: number, ctx: DecideContext): NewJob {
  // Its own lane, so no thread's work waits behind it.
  return {
    id: ctx.newId("job"),
    type: "schedule-due",
    threadId: null,
    payload: { scheduleId: schedule.id, at },
    runAt: at,
  };
}

function checkTarget(
  projectId: ProjectId,
  threadId: ThreadId | null,
  instanceId: ScheduleView["instanceId"],
  read: ReadModel,
): Decision | null {
  const project = read.project(projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  if (threadId !== null && read.thread(threadId)?.projectId !== projectId) {
    return reject("not_found", "That thread is not in this project.");
  }
  if (instanceId !== null && !read.instance(instanceId)) {
    return reject("not_found", "No such account.");
  }
  return null;
}

const PASSED = "That time has already passed.";

export function decideScheduleCreate(
  payload: CommandPayload<"schedule.create">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const invalid = checkTarget(payload.projectId, payload.threadId, payload.instanceId, read);
  if (invalid) return invalid;
  const nextRunAt = nextRunAfter(payload.recurrence, payload.timeZone, ctx.now, ctx.now);
  if (nextRunAt === null) return reject("validation_failed", PASSED);
  const schedule: ScheduleView = {
    id: ctx.newId("schedule"),
    projectId: payload.projectId,
    label: payload.label,
    prompt: payload.prompt,
    recurrence: payload.recurrence,
    timeZone: payload.timeZone,
    threadId: payload.threadId,
    instanceId: payload.instanceId,
    enabled: true,
    nextRunAt,
    lastRunAt: null,
    lastThreadId: null,
    lastError: null,
    createdAt: ctx.now,
  };
  return accept(
    [{ event: { type: "schedule.created", payload: { schedule } }, ...scope(schedule.projectId) }],
    [dueJob(schedule, nextRunAt, ctx)],
    [schedule.id],
  );
}

/** A change to when it runs plans the next run afresh from now; the old plan's job drops. */
export function decideScheduleUpdate(
  payload: CommandPayload<"schedule.update">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const schedule = read.schedule(payload.scheduleId);
  if (!schedule) return reject("not_found", "No such scheduled task.");
  const { scheduleId, ...fields } = payload;
  const patch: Partial<ScheduleView> = Object.fromEntries(
    Object.entries(fields).filter(([, v]) => v !== undefined),
  );
  if (Object.keys(patch).length === 0) return accept([]);
  const next = { ...schedule, ...patch };
  const invalid = checkTarget(next.projectId, next.threadId, next.instanceId, read);
  if (invalid) return invalid;
  const jobs: NewJob[] = [];
  if (next.enabled && (patch.recurrence !== undefined || patch.timeZone !== undefined)) {
    const at = nextRunAfter(next.recurrence, next.timeZone, ctx.now, ctx.now);
    if (at === null) return reject("validation_failed", PASSED);
    patch.nextRunAt = at;
    jobs.push(dueJob(schedule, at, ctx));
  }
  return accept(
    [
      {
        event: { type: "schedule.updated", payload: { scheduleId, patch } },
        ...scope(schedule.projectId),
      },
    ],
    jobs,
  );
}

export function decideScheduleSetEnabled(
  payload: CommandPayload<"schedule.setEnabled">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const schedule = read.schedule(payload.scheduleId);
  if (!schedule) return reject("not_found", "No such scheduled task.");
  if (schedule.enabled === payload.enabled) return accept([]);
  const event = (patch: Partial<ScheduleView>): NewEvent => ({
    event: { type: "schedule.updated", payload: { scheduleId: schedule.id, patch } },
    ...scope(schedule.projectId),
  });
  if (!payload.enabled) return accept([event({ enabled: false, nextRunAt: null })]);
  // Turned back on: runs missed while it was off are skipped; the next one is planned from now.
  const at = nextRunAfter(schedule.recurrence, schedule.timeZone, ctx.now, ctx.now);
  if (at === null) return reject("validation_failed", PASSED);
  return accept([event({ enabled: true, nextRunAt: at })], [dueJob(schedule, at, ctx)]);
}

export function decideScheduleDelete(
  payload: CommandPayload<"schedule.delete">,
  read: ReadModel,
): Decision {
  const schedule = read.schedule(payload.scheduleId);
  if (!schedule) return reject("not_found", "No such scheduled task.");
  return accept([
    {
      event: { type: "schedule.deleted", payload: { scheduleId: schedule.id } },
      ...scope(schedule.projectId),
    },
  ]);
}

type Started = { kind: "started"; decision: Extract<Decision, { kind: "accept" }> } & {
  threadId: ThreadId;
  runId: RunId;
};
type NotStarted = { kind: "failed"; code: ErrorCode; message: string; permanent: boolean };

/**
 * Send the schedule's prompt as the user would, marked as scheduled: into its thread (queued
 * behind any run there), or into a new thread named after the schedule. All or nothing: a new
 * thread is only made if the message can go into it.
 */
function start(schedule: ScheduleView, read: ReadModel, ctx: DecideContext): Started | NotStarted {
  const project = read.project(schedule.projectId);
  if (!project || project.removedAt !== null) {
    return { kind: "failed", code: "not_found", message: "No such project.", permanent: true };
  }
  const send = (threadId: ThreadId, view: ReadModel) =>
    decideRunSend({ threadId, text: schedule.prompt, attachmentIds: [] }, view, ctx, "scheduled");
  const failed = (d: Decision): NotStarted =>
    d.kind === "reject"
      ? { kind: "failed", code: d.code, message: d.message, permanent: false }
      : { kind: "failed", code: "internal", message: "Not started.", permanent: false };

  if (schedule.threadId !== null) {
    if (!read.thread(schedule.threadId)) {
      return { kind: "failed", code: "not_found", message: "Its thread is gone.", permanent: true };
    }
    const sent = send(schedule.threadId, read);
    if (sent.kind !== "accept") return failed(sent);
    return {
      kind: "started",
      decision: sent,
      threadId: schedule.threadId,
      runId: sent.createdIds[0] as RunId,
    };
  }

  const created = decideThreadCreate(
    {
      projectId: schedule.projectId,
      title: schedule.label,
      ...(schedule.instanceId ? { instanceId: schedule.instanceId } : {}),
      // A worktree per scheduled run would pile up: schedules work in the project (decision 246).
      binding: { kind: "project-root" },
    },
    read,
    ctx,
  );
  if (created.kind !== "accept") return failed(created);
  const first = created.events[0]?.event;
  if (first?.type !== "thread.created") return failed(created);
  const thread: ThreadView = first.payload.thread;
  // The message is decided against the thread as it will be once this commit lands.
  const view: ReadModel = {
    ...read,
    thread: (id) => (id === thread.id ? thread : read.thread(id)),
  };
  const sent = send(thread.id, view);
  if (sent.kind !== "accept") return failed(sent);
  return {
    kind: "started",
    decision: {
      kind: "accept",
      events: [...created.events, ...sent.events],
      jobs: [...created.jobs, ...sent.jobs],
      createdIds: [...created.createdIds, ...sent.createdIds],
    },
    threadId: thread.id,
    runId: sent.createdIds[0] as RunId,
  };
}

function fired(
  schedule: ScheduleView,
  at: number,
  outcome: Started | NotStarted,
  next: { nextRunAt: number | null; enabled: boolean },
): NewEvent {
  return {
    event: {
      type: "schedule.fired",
      payload: {
        scheduleId: schedule.id,
        at,
        threadId: outcome.kind === "started" ? outcome.threadId : null,
        runId: outcome.kind === "started" ? outcome.runId : null,
        error: outcome.kind === "failed" ? outcome.code : null,
        ...next,
      },
    },
    ...scope(schedule.projectId),
  };
}

/**
 * The planned time came. A run that cannot start is recorded on the schedule, which keeps going
 * (the account may be back next time), unless what it sends to is gone: then it turns off.
 * If the server was off at the planned time, it runs once now and the runs missed are skipped.
 */
export function decideScheduleDue(
  payload: Extract<InternalCommand, { type: "schedule.due" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const schedule = read.schedule(payload.scheduleId);
  if (!schedule?.enabled || schedule.nextRunAt !== payload.at) {
    return { kind: "drop", reason: "schedule changed" };
  }
  const outcome = start(schedule, read, ctx);
  const permanent = outcome.kind === "failed" && outcome.permanent;
  const nextRunAt = permanent
    ? null
    : nextRunAfter(
        schedule.recurrence,
        schedule.timeZone,
        Math.max(ctx.now, payload.at),
        payload.at,
      );
  const next = { nextRunAt, enabled: nextRunAt !== null };
  const events = [fired(schedule, ctx.now, outcome, next)];
  const jobs = nextRunAt === null ? [] : [dueJob(schedule, nextRunAt, ctx)];
  if (outcome.kind === "failed") return accept(events, jobs);
  const { decision } = outcome;
  return accept([...decision.events, ...events], [...decision.jobs, ...jobs], decision.createdIds);
}

/** Run it once now, outside its plan. A run that cannot start is refused with its reason. */
export function decideScheduleRunNow(
  payload: CommandPayload<"schedule.runNow">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const schedule = read.schedule(payload.scheduleId);
  if (!schedule) return reject("not_found", "No such scheduled task.");
  const outcome = start(schedule, read, ctx);
  if (outcome.kind === "failed") return reject(outcome.code, outcome.message);
  const { decision } = outcome;
  return accept(
    [
      ...decision.events,
      fired(schedule, ctx.now, outcome, {
        nextRunAt: schedule.nextRunAt,
        enabled: schedule.enabled,
      }),
    ],
    decision.jobs,
    decision.createdIds,
  );
}
