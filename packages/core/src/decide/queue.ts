import type { CommandPayload } from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { ReadModel } from "../ports.ts";
import { decideThreadSetInstance } from "./instance.ts";
import { turnStartJob } from "./settle.ts";

/** A queued run leaves the queue before it starts; its text goes back to the composer. */
export function decideCancelQueued(
  payload: CommandPayload<"run.cancelQueued">,
  read: ReadModel,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return reject("not_found", "No such run.");
  if (run.status !== "queued" || run.attempt > 0) {
    return reject("run_not_queued", "That message already started.");
  }
  const message = run.userMessageId ? read.message(run.userMessageId) : null;
  return accept([
    {
      event: {
        type: "run.dequeued",
        payload: {
          runId: run.id,
          threadId: run.threadId,
          messageId: message?.id ?? null,
          text: message?.text ?? "",
        },
      },
      threadId: run.threadId,
      runId: run.id,
    },
  ]);
}

/** Resume a paused queue: the earliest queued run starts if nothing is running. */
export function decideResumeQueue(
  payload: CommandPayload<"run.resumeQueue">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (!thread.queuePaused) return accept([]);
  const next = read.activeRun(thread.id) ? null : read.nextQueuedRun(thread.id);
  return accept(
    [
      {
        event: { type: "thread.queueResumed", payload: { threadId: thread.id } },
        threadId: thread.id,
      },
    ],
    next ? [turnStartJob(thread.id, next.id, ctx)] : [],
  );
}

/** Retry the thread's latest run as a new attempt of the same run (03). */
export function decideRunRetry(
  payload: CommandPayload<"run.retry">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return reject("not_found", "No such run.");
  if (run.status !== "failed" && run.status !== "interrupted") {
    return reject("run_not_retryable", "Only a failed or stopped run can be retried.");
  }
  if (read.lastRun(run.threadId)?.id !== run.id) {
    return reject("run_not_retryable", "Only the latest run can be retried.");
  }
  if (read.activeRun(run.threadId) || read.nextQueuedRun(run.threadId)) {
    return reject("thread_busy", "Wait for the current run to finish.");
  }
  const thread = read.thread(run.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const moving = payload.instanceId !== undefined && payload.instanceId !== thread.instanceId;
  // Nothing retries into a limit that has not reset yet (S17); another account may go on now.
  const resetAt = run.failure?.code === "usage_limit" ? run.failure.resetAt : undefined;
  if (!moving && resetAt !== undefined && resetAt > ctx.now) {
    return reject("usage_limit", "The usage limit has not reset yet.");
  }
  // On another account: the thread moves first, carrying its conversation (decision 264).
  const moved =
    moving && payload.instanceId
      ? decideThreadSetInstance({ threadId: thread.id, instanceId: payload.instanceId }, read)
      : null;
  if (moved?.kind === "reject" || moved?.kind === "drop") return moved;
  const instance = ctx.instances.get(payload.instanceId ?? thread.instanceId);
  if (!instance?.enabled || !instance.available) {
    return reject("instance_disabled", "This thread's provider is not available.");
  }
  const events: NewEvent[] = [
    ...(moved?.events ?? []),
    {
      event: { type: "run.retried", payload: { runId: run.id, threadId: run.threadId } },
      threadId: run.threadId,
      runId: run.id,
    },
  ];
  if (read.thread(run.threadId)?.queuePaused) {
    events.push({
      event: { type: "thread.queueResumed", payload: { threadId: run.threadId } },
      threadId: run.threadId,
    });
  }
  return accept(events, [turnStartJob(run.threadId, run.id, ctx)]);
}

/** A few seconds past the reset, so the retry does not race the provider's own clock. */
const RESET_GRACE_MS = 15_000;

/**
 * Retry a usage-limited run by itself once the limit resets (05 rule 17). Opt-in: by default a
 * limit fails the run and nothing retries automatically (S17).
 */
export function decideRunRetryAtReset(
  payload: CommandPayload<"run.retryAtReset">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return reject("not_found", "No such run.");
  const resetAt = run.failure?.code === "usage_limit" ? run.failure.resetAt : undefined;
  if (run.status !== "failed" || resetAt === undefined) {
    return reject(
      "run_not_retryable",
      "Only a run stopped by a usage limit with a known reset time can wait for it.",
    );
  }
  if (read.lastRun(run.threadId)?.id !== run.id) {
    return reject("run_not_retryable", "Only the latest run can be retried.");
  }
  if (run.retryAt !== null) return accept([]);
  const at = Math.max(resetAt, ctx.now) + RESET_GRACE_MS;
  return accept(
    [
      {
        event: {
          type: "run.retryScheduled",
          payload: { runId: run.id, threadId: run.threadId, at },
        },
        threadId: run.threadId,
        runId: run.id,
      },
    ],
    // Its own lane, so the thread's other work never waits behind it.
    [
      {
        id: ctx.newId("job"),
        type: "run-retry-due",
        threadId: null,
        payload: { runId: run.id, at },
        runAt: at,
      },
    ],
  );
}

export function decideCancelRetryAtReset(
  payload: CommandPayload<"run.cancelRetryAtReset">,
  read: ReadModel,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return reject("not_found", "No such run.");
  if (run.retryAt === null) return accept([]);
  return accept([
    {
      event: { type: "run.retryUnscheduled", payload: { runId: run.id, threadId: run.threadId } },
      threadId: run.threadId,
      runId: run.id,
    },
  ]);
}

/** The scheduled time came: retry as the user would, or stop waiting if that is no longer possible. */
export function decideRunRetryDue(
  payload: Extract<InternalCommand, { type: "run.retryDue" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run || run.retryAt !== payload.at) return { kind: "drop", reason: "schedule changed" };
  const retried = decideRunRetry({ runId: run.id }, read, ctx);
  if (retried.kind === "accept") return retried;
  return accept([
    {
      event: { type: "run.retryUnscheduled", payload: { runId: run.id, threadId: run.threadId } },
      threadId: run.threadId,
      runId: run.id,
    },
  ]);
}

/** Recovery pauses a thread's queue so nothing the user queued starts on its own after a crash. */
export function decidePauseQueue(
  payload: Extract<InternalCommand, { type: "thread.pauseQueue" }>["payload"],
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread || thread.queuePaused || !read.nextQueuedRun(thread.id)) {
    return { kind: "drop", reason: "nothing to pause" };
  }
  return accept([
    {
      event: {
        type: "thread.queuePaused",
        payload: { threadId: thread.id, reason: payload.reason },
      },
      threadId: thread.id,
    },
  ]);
}
