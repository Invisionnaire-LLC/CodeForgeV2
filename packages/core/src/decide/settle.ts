import type {
  AskId,
  ItemId,
  ItemPayload,
  ItemStatus,
  RunFailure,
  RunId,
  RunView,
  ThreadId,
} from "@codeforge/contracts";
import type { TurnFailure } from "../adapter.ts";
import type { DecideContext, NewEvent } from "../commands.ts";
import type { NewJob, ReadModel } from "../ports.ts";

export const TERMINAL_RUN = new Set(["completed", "failed", "interrupted"]);
export const ACTIVE_RUN = new Set(["starting", "running", "waiting"]);
export const TERMINAL_ITEM = new Set<ItemStatus>(["done", "failed", "stopped"]);

export interface TrackedItem {
  id: ItemId;
  status: ItemStatus;
  payload: ItemPayload;
}

/** Items and asks this decision already knows about, beyond what the read model shows. */
export interface BatchState {
  openItems: TrackedItem[];
  knownItemIds: Set<ItemId>;
  openAskIds: AskId[];
  closedAskIds: Set<AskId>;
  /** Steers delivered within this batch, so they are not requeued. */
  deliveredSteers: Set<string>;
  /** The item sequence to use next, when the batch already opened items. */
  nextSequence?: number;
}

export const emptyBatch = (): BatchState => ({
  openItems: [],
  knownItemIds: new Set(),
  openAskIds: [],
  closedAskIds: new Set(),
  deliveredSteers: new Set(),
});

export function turnStartJob(
  threadId: ThreadId,
  runId: RunId,
  ctx: DecideContext,
  continuation = false,
): NewJob {
  return {
    id: ctx.newId("job"),
    type: "turn-start",
    threadId,
    payload: continuation ? { runId, continuation } : { runId },
  };
}

/** A notice item in the run's timeline. The text is a catalog key, translated by the client. */
export function noticeEvent(
  run: Pick<RunView, "id" | "threadId">,
  ctx: DecideContext,
  sequence: number,
  notice: {
    level: "info" | "warning" | "error";
    code: string;
    textKey: string;
    params?: Record<string, string | number>;
    action?: "force-stop" | "retry" | "review-hooks" | "sign-in-gh" | "apply-theme";
  },
  nativeRef?: string,
): NewEvent {
  return {
    event: {
      type: "item.opened",
      payload: {
        item: {
          id: ctx.newId("item"),
          threadId: run.threadId,
          runId: run.id,
          sequence,
          kind: "notice",
          status: "done",
          startedAt: ctx.now,
          endedAt: ctx.now,
          payload: { ...notice, params: notice.params ?? {} },
          parentItemId: null,
        },
      },
    },
    threadId: run.threadId,
    runId: run.id,
    ...(nativeRef ? { meta: { nativeRef } } : {}),
  };
}

/**
 * A checkpoint of the thread's workspace: pending now, captured by a job in the thread's lane, so
 * the next queued run starts only after it settles (or times out).
 */
export function checkpointCapture(
  threadId: ThreadId,
  runId: RunId | null,
  ctx: DecideContext,
): { event: NewEvent; job: NewJob } {
  const checkpointId = ctx.newId("checkpoint");
  return {
    event: {
      event: {
        type: "checkpoint.pending",
        payload: {
          checkpoint: {
            id: checkpointId,
            threadId,
            runId,
            status: "pending",
            skipped: [],
            error: null,
            createdAt: ctx.now,
          },
        },
      },
      threadId,
      ...(runId ? { runId } : {}),
    },
    job: {
      id: ctx.newId("job"),
      type: "checkpoint-capture",
      threadId,
      payload: { checkpointId, threadId },
    },
  };
}

export interface Settled {
  events: NewEvent[];
  /** Runs created from steers the agent never read; they keep their original place in the queue. */
  requeued: { id: RunId; createdAt: number }[];
  /** The checkpoint capture, ahead of anything else in the thread's lane. */
  jobs: NewJob[];
}

/**
 * Every terminal path closes the run's open items and asks and writes a final run state. Once a
 * Stop was accepted the run ends `interrupted`, whatever the provider reported. A partial item is
 * never recorded as done: `stopped` on a normal end or a stop, `failed` on an error. Steers the
 * agent never read go back into the queue at their original position.
 */
export function settleRun(
  run: RunView,
  reported: "completed" | "failed",
  failure: TurnFailure | null,
  read: ReadModel,
  ctx: DecideContext,
  batch: BatchState = emptyBatch(),
  nativeTurnRef?: string,
): Settled {
  const outcome = run.stopRequestedAt !== null ? "interrupted" : reported;
  const scope = { threadId: run.threadId, runId: run.id };
  const leftovers: TrackedItem[] = [
    ...batch.openItems,
    ...read
      .openItems(run.id)
      .filter((i) => !batch.knownItemIds.has(i.id))
      .map((i) => ({ id: i.id, status: i.status, payload: i.payload })),
  ];
  const itemStatus: ItemStatus = outcome === "failed" ? "failed" : "stopped";
  const events: NewEvent[] = leftovers.map((item) => ({
    event: {
      type: "item.closed",
      payload: {
        itemId: item.id,
        threadId: run.threadId,
        status: itemStatus,
        endedAt: ctx.now,
        payload: item.payload,
      },
    },
    ...scope,
  }));

  const askIds = [
    ...batch.openAskIds,
    ...read
      .openAsks(run.id)
      .map((a) => a.id)
      .filter((id) => !batch.openAskIds.includes(id)),
  ].filter((id) => !batch.closedAskIds.has(id));
  for (const askId of askIds) {
    events.push({
      event: {
        type: "ask.dismissed",
        payload: { askId, threadId: run.threadId, answer: null, resolvedAt: ctx.now },
      },
      ...scope,
    });
  }

  const runFailure: RunFailure | null =
    outcome === "failed" && failure
      ? {
          code: failure.code,
          message: failure.message,
          ...(failure.resetAt === undefined ? {} : { resetAt: failure.resetAt }),
        }
      : null;
  events.push({
    event: {
      type:
        outcome === "completed"
          ? "run.completed"
          : outcome === "interrupted"
            ? "run.interrupted"
            : "run.failed",
      payload: { runId: run.id, threadId: run.threadId, endedAt: ctx.now, failure: runFailure },
    },
    ...scope,
    ...(nativeTurnRef ? { meta: { nativeRef: nativeTurnRef } } : {}),
  });

  // A run whose provider turn began may have changed files: snapshot the workspace (07).
  const jobs: NewJob[] = [];
  if (run.startedAt !== null) {
    const capture = checkpointCapture(run.threadId, run.id, ctx);
    events.push(capture.event);
    jobs.push(capture.job);
  }

  const requeued: Settled["requeued"] = [];
  let ordinal = read.maxRunOrdinal(run.threadId);
  for (const steer of read.pendingSteers(run.id)) {
    if (batch.deliveredSteers.has(steer.id)) continue;
    const runId = ctx.newId("run");
    ordinal += 1;
    requeued.push({ id: runId, createdAt: steer.createdAt });
    events.push(
      {
        event: {
          type: "message.steered",
          payload: {
            threadId: run.threadId,
            runId,
            message: { ...steer, runId, steer: "requeued" },
            state: "requeued",
          },
        },
        threadId: run.threadId,
        runId,
      },
      {
        event: {
          type: "run.queued",
          payload: {
            run: {
              id: runId,
              threadId: run.threadId,
              ordinal,
              author: "user",
              userMessageId: steer.id,
              status: "queued",
              attempt: 0,
              startedAt: null,
              endedAt: null,
              failure: null,
              stopRequestedAt: null,
              recoveries: 0,
              checkpointState: "none",
              rolledBackAt: null,
              retryAt: null,
              startup: null,
              // Its original position: the queue runs in creation order.
              createdAt: steer.createdAt,
            },
            message: null,
          },
        },
        threadId: run.threadId,
        runId,
      },
    );
  }
  return { events, requeued, jobs };
}

/**
 * After a run settles the next queued run starts, unless the queue is paused. Queued runs start in
 * creation order, including steers that were requeued in this decision.
 */
export function nextRunJobs(
  threadId: ThreadId,
  settled: { runId: RunId; requeued: Settled["requeued"] },
  read: ReadModel,
  ctx: DecideContext,
  pausedNow = false,
): NewJob[] {
  if (pausedNow || read.thread(threadId)?.queuePaused) return [];
  const stored = read.nextQueuedRun(threadId);
  const candidates = [
    ...settled.requeued,
    ...(stored && stored.id !== settled.runId ? [stored] : []),
  ].sort((a, b) => a.createdAt - b.createdAt);
  const [next] = candidates;
  return next ? [turnStartJob(threadId, next.id, ctx)] : [];
}
