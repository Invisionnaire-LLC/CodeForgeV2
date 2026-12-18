import type { CommandPayload, RunView, ThreadView } from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { CheckpointRecord, NewJob, ReadModel } from "../ports.ts";
import { noticeEvent } from "./settle.ts";

/** Runs still in the conversation, oldest first. */
const visibleRuns = (read: ReadModel, thread: ThreadView): RunView[] =>
  read.runsOf(thread.id).filter((r) => r.rolledBackAt === null && r.status !== "queued");

/** The directory the thread's agent works in. */
export const threadDirectory = (thread: ThreadView, projectRoot: string): string =>
  thread.worktree?.path || projectRoot;

/**
 * Commands that rewrite the workspace see the thread as busy while anything could still change it:
 * an active or queued run, or a checkpoint not yet captured (03, 07).
 */
function workspaceGate(read: ReadModel, thread: ThreadView, files = true): Decision | null {
  if (read.activeRun(thread.id)) return reject("thread_busy", "Wait for the current run to end.");
  if (read.nextQueuedRun(thread.id)) {
    return reject("thread_busy", "Cancel or run the queued messages first.");
  }
  // The rest only matters when files are written.
  if (!files) return null;
  if (read.pendingCheckpointCount(thread.id) > 0) {
    return reject(
      "checkpoint_pending",
      "The last checkpoint is still being saved. Try again soon.",
    );
  }
  // Restoring would wipe the work of another thread running in the same folder (07).
  const project = read.project(thread.projectId);
  const dir = threadDirectory(thread, project?.rootPath ?? "");
  for (const otherId of read.unarchivedThreadIds(thread.projectId)) {
    if (otherId === thread.id) continue;
    const other = read.thread(otherId);
    if (
      other &&
      threadDirectory(other, project?.rootPath ?? "") === dir &&
      read.activeRun(other.id)
    ) {
      return reject("workspace_busy", "Another thread is running in this folder.");
    }
  }
  return null;
}

function usable(checkpoint: CheckpointRecord | null): Decision | null {
  if (!checkpoint) return reject("checkpoint_missing", "There is no checkpoint for that point.");
  if (checkpoint.status === "pending") {
    return reject("checkpoint_pending", "That checkpoint is still being saved.");
  }
  if (checkpoint.status !== "captured") {
    return reject(
      "checkpoint_missing",
      "That checkpoint could not be saved, so it cannot be restored.",
    );
  }
  return null;
}

export interface RollbackTarget {
  checkpoint: CheckpointRecord | null;
  /** Runs leaving the conversation. */
  runIds: RunView["id"][];
  /** The end of the last kept turn; null when no turn is kept (a fresh conversation). */
  toTurnRef: string | null;
}

/**
 * Where "before run N" or "after run N" lands: the checkpoint at the end of the last kept run that
 * reached the provider (or the baseline when none did), and the runs after the point.
 */
export function rollbackTarget(
  read: ReadModel,
  thread: ThreadView,
  target: RunView,
  position: "before" | "after",
): RollbackTarget {
  const runs = visibleRuns(read, thread);
  const kept = runs.filter((r) =>
    position === "before" ? r.ordinal < target.ordinal : r.ordinal <= target.ordinal,
  );
  const lastStarted = kept.filter((r) => r.startedAt !== null).at(-1);
  const checkpoint = lastStarted
    ? read.checkpointOfRun(lastStarted.id)
    : read.baselineCheckpoint(thread.id);
  const toTurnRef =
    kept
      .map((r) => read.runNativeTurnRef(r.id))
      .filter((ref): ref is string => ref !== null)
      .at(-1) ?? null;
  return {
    checkpoint,
    runIds: runs.filter((r) => !kept.includes(r)).map((r) => r.id),
    toTurnRef,
  };
}

/**
 * Roll back files and conversation (07). Rejected before anything changes when the provider
 * cannot roll back its conversation: the client offers "restore files only" instead (S32).
 */
export function decideCheckpointRollback(
  payload: CommandPayload<"checkpoint.rollback">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const run = read.run(payload.targetRunId);
  if (!run || run.threadId !== thread.id) return reject("not_found", "No such run.");
  if (run.rolledBackAt !== null) return reject("not_found", "That run was already rolled back.");
  if (ctx.instances.get(thread.instanceId)?.rollback !== "conversation") {
    return reject(
      "capability_unsupported",
      "This provider cannot roll back its conversation. You can restore the files only.",
    );
  }
  const gate = workspaceGate(read, thread, payload.restoreFiles);
  if (gate) return gate;
  const target = rollbackTarget(read, thread, run, payload.position);
  if (payload.restoreFiles) {
    const bad = usable(target.checkpoint);
    if (bad || !target.checkpoint) return bad ?? reject("checkpoint_missing", "No checkpoint.");
  }
  // Undoing a compaction needs a provider that can rewind past one (04, compaction).
  const compacted = new Set(read.runsWithItemKind(thread.id, "compaction"));
  if (
    target.runIds.some((id) => compacted.has(id)) &&
    !read.instance(thread.instanceId)?.capabilities.rollbackPastCompaction
  ) {
    return reject(
      "capability_unsupported",
      "The agent compacted its conversation after that point, and this provider cannot rewind past a compaction. You can restore the files only.",
    );
  }
  return accept(
    [],
    [
      rollbackJob(ctx, {
        threadId: thread.id,
        checkpointId: payload.restoreFiles ? (target.checkpoint?.id ?? null) : null,
        runIds: target.runIds,
        conversation: { toTurnRef: target.toTurnRef },
        discardLocalChanges: payload.discardLocalChanges,
      }),
    ],
  );
}

/** Restore files only: the conversation stays; a notice says the agent's memory is unchanged. */
export function decideRestoreFiles(
  payload: CommandPayload<"checkpoint.restoreFiles">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const checkpoint = read.checkpoint(payload.checkpointId);
  if (!checkpoint || checkpoint.threadId !== thread.id) {
    return reject("checkpoint_missing", "There is no such checkpoint.");
  }
  const gate = workspaceGate(read, thread);
  if (gate) return gate;
  const bad = usable(checkpoint);
  if (bad) return bad;
  return accept(
    [],
    [
      rollbackJob(ctx, {
        threadId: thread.id,
        checkpointId: checkpoint.id,
        runIds: [],
        conversation: null,
        discardLocalChanges: payload.discardLocalChanges,
      }),
    ],
  );
}

function rollbackJob(ctx: DecideContext, payload: NewJob<"rollback">["payload"]): NewJob {
  return { id: ctx.newId("job"), type: "rollback", threadId: payload.threadId, payload };
}

/** The capture job's outcome. A failed capture is visible and never fails the run (07). */
export function decideCheckpointRecord(
  payload: Extract<InternalCommand, { type: "checkpoint.record" }>["payload"],
  read: ReadModel,
): Decision {
  const checkpoint = read.checkpoint(payload.checkpointId);
  if (checkpoint?.status !== "pending") {
    return { kind: "drop", reason: "checkpoint already settled" };
  }
  const scope = {
    threadId: checkpoint.threadId,
    ...(checkpoint.runId ? { runId: checkpoint.runId } : {}),
  };
  const { outcome } = payload;
  if (outcome.kind === "captured") {
    return accept([
      {
        event: {
          type: "checkpoint.captured",
          payload: {
            checkpointId: checkpoint.id,
            threadId: checkpoint.threadId,
            runId: checkpoint.runId,
            parentId: outcome.parentId,
            commit: outcome.commit,
            tree: outcome.tree,
            skipped: outcome.skipped,
          },
        },
        ...scope,
      },
    ]);
  }
  return accept([
    {
      event: {
        type: "checkpoint.failed",
        payload: {
          checkpointId: checkpoint.id,
          threadId: checkpoint.threadId,
          runId: checkpoint.runId,
          error: outcome.error,
          unavailable: outcome.unavailable,
        },
      },
      ...scope,
    },
  ]);
}

/** The last run still shown, where notices about work outside a run appear. */
function noticeRun(read: ReadModel, threadId: ThreadView["id"]): RunView | null {
  const thread = read.thread(threadId);
  return thread ? (visibleRuns(read, thread).at(-1) ?? null) : null;
}

/** Rollback side effects are done: record them, hide the later runs, point the session. */
export function decideRollbackComplete(
  payload: Extract<InternalCommand, { type: "rollback.complete" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return { kind: "drop", reason: "thread gone" };
  const scope = { threadId: thread.id };
  const events: NewEvent[] = [];
  if (payload.checkpointId !== null && payload.filesError === undefined) {
    events.push({
      event: {
        type: "checkpoint.restored",
        payload: {
          checkpointId: payload.checkpointId,
          threadId: thread.id,
          written: payload.written,
          deleted: payload.deleted,
        },
      },
      ...scope,
    });
  }
  const runIds = payload.runIds.filter((id) => read.run(id)?.rolledBackAt === null);
  if (runIds.length > 0) {
    events.push({
      event: {
        type: "run.rolledBack",
        payload: { threadId: thread.id, runIds, rolledBackAt: ctx.now },
      },
      ...scope,
    });
  }
  if (payload.nativeSessionId !== undefined) {
    events.push({
      event: {
        type: "session.updated",
        payload: {
          threadId: thread.id,
          instanceId: thread.instanceId,
          nativeSessionId: payload.nativeSessionId,
        },
      },
      ...scope,
    });
  }
  const anchor = visibleRuns(read, thread)
    .filter((r) => !runIds.includes(r.id))
    .at(-1);
  if (anchor) {
    const conversation = payload.nativeSessionId !== undefined;
    events.push(
      noticeEvent(anchor, ctx, read.maxItemSequence(thread.id) + 1, {
        level: payload.filesError === undefined ? "info" : "error",
        code: payload.filesError === undefined ? "rolled_back" : "restore_failed",
        textKey:
          payload.filesError !== undefined
            ? "notice.rollbackFilesFailed"
            : payload.checkpointId === null
              ? "notice.conversationRewound"
              : conversation
                ? "notice.rolledBack"
                : "notice.filesRestored",
        params: {
          runs: runIds.length,
          written: payload.written,
          deleted: payload.deleted,
          ...(payload.filesError === undefined ? {} : { error: payload.filesError }),
        },
      }),
    );
  }
  return accept(events);
}

/** A worktree for a thread was created, or could not be. */
export function decideWorktreeResult(
  payload: Extract<InternalCommand, { type: "worktree.result" }>["payload"],
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread?.worktree) return { kind: "drop", reason: "no worktree binding" };
  const worktree =
    "projectFolder" in payload
      ? null
      : "path" in payload
        ? { path: payload.path, branch: thread.worktree.branch, state: "ready" as const }
        : {
            path: "",
            branch: thread.worktree.branch,
            state: "failed" as const,
            error: payload.error,
          };
  return accept([
    {
      event: { type: "thread.worktreeUpdated", payload: { threadId: thread.id, worktree } },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

export function decideThreadNotice(
  payload: Extract<InternalCommand, { type: "thread.notice" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = noticeRun(read, payload.threadId);
  if (!run) return { kind: "drop", reason: "no run to attach the notice to" };
  const { threadId: _t, ...notice } = payload;
  return accept([noticeEvent(run, ctx, read.maxItemSequence(run.threadId) + 1, notice)]);
}

/** A page item in the latest run's timeline; the client loads the stored page into a frame. */
export function decideThreadPage(
  payload: Extract<InternalCommand, { type: "thread.page" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = noticeRun(read, payload.threadId);
  if (!run) return { kind: "drop", reason: "no run to show the page in" };
  const { threadId, ...page } = payload;
  return accept([
    {
      event: {
        type: "item.opened",
        payload: {
          item: {
            id: ctx.newId("item"),
            threadId,
            runId: run.id,
            sequence: read.maxItemSequence(threadId) + 1,
            kind: "page",
            status: "done",
            startedAt: ctx.now,
            endedAt: ctx.now,
            payload: page,
            parentItemId: null,
          },
        },
      },
      threadId,
      runId: run.id,
    },
  ]);
}

/** Failed workspace jobs: recorded where the user will see them; none fails a run. */
export function decideWorkspaceJobFailed(
  payload: Extract<InternalCommand, { type: "job.failed" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const job = payload.job;
  if (!job) return accept([]);
  switch (job.type) {
    case "checkpoint-capture":
      return decideCheckpointRecord(
        {
          checkpointId: job.payload.checkpointId,
          outcome: {
            kind: "failed",
            error: payload.failure.message,
            unavailable: payload.failure.code === "not_a_git_repo",
          },
        },
        read,
      );
    case "worktree-create":
      return decideWorktreeResult(
        { threadId: job.payload.threadId, error: payload.failure.message },
        read,
      );
    case "rollback":
      return decideThreadNotice(
        {
          threadId: job.payload.threadId,
          level: "error",
          code: payload.failure.code,
          textKey: "notice.rollbackFailed",
          params: { error: payload.failure.message },
        },
        read,
        ctx,
      );
    default:
      return accept([]);
  }
}
