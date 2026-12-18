import type {
  CheckpointId,
  ErrorCode,
  InstanceId,
  SkippedFile,
  ThreadId,
} from "@codeforge/contracts";
import type { IdGenerator, Logger, Scheduler } from "@codeforge/shared";
import type { ProviderAdapter } from "./adapter.ts";
import { threadDirectory } from "./decide/checkpoint.ts";
import type { Engine } from "./engine.ts";
import { JobError, type JobHandler } from "./jobs.ts";
import type { SessionManager } from "./sessions.ts";

/** A workspace failure with a stable code (the server maps git and path errors to these). */
export class WorkspaceError extends Error {
  readonly code: ErrorCode;
  readonly paths: string[];
  constructor(code: ErrorCode, message: string, paths: string[] = []) {
    super(message);
    this.name = "WorkspaceError";
    this.code = code;
    this.paths = paths;
  }
}

/** Workspace I/O the core's jobs need; the server implements it over git (07). */
export interface WorkspacePort {
  /** Snapshot the folder under a hidden ref. `null` when the folder is not in a git repository. */
  capture(input: {
    cwd: string;
    ref: string;
    parentCommit: string | null;
    message: string;
  }): Promise<{ commit: string; tree: string; skipped: SkippedFile[] } | null>;
  /** Paths that differ between the folder now and a checkpoint commit. */
  changedSince(cwd: string, commit: string): Promise<string[]>;
  /** What restoring would change; throws `submodule_changes` when it would touch a submodule. */
  planRestore(cwd: string, commit: string): Promise<{ written: string[]; deleted: string[] }>;
  restore(cwd: string, commit: string): Promise<{ written: string[]; deleted: string[] }>;
  createWorktree(input: {
    projectRoot: string;
    branch: string;
    baseRef: string | null;
    /** The folder worktrees go in, a folder per project; null is beside the project. */
    baseDir?: string | null;
  }): Promise<string>;
  removeWorktree(input: { projectRoot: string; path: string; force: boolean }): Promise<void>;
  /** A new, empty folder under `parent` (made if missing); the name gets a suffix when taken. */
  createFolder(input: { parent: string; name: string }): Promise<string>;
  /** Deletes a folder made by `createFolder`, with what is in it; refuses one not in `parent`. */
  removeFolder(input: { parent: string; path: string }): Promise<void>;
  deleteCheckpointRefs(cwd: string, threadId: ThreadId): Promise<void>;
}

export const checkpointRef = (threadId: ThreadId, checkpointId: CheckpointId) =>
  `refs/codeforge/checkpoints/${threadId}/${checkpointId}`;

export interface WorkspaceJobDeps {
  engine: Engine;
  sessions: SessionManager;
  ids: IdGenerator;
  logger: Logger;
  scheduler: Scheduler;
  workspace: WorkspacePort;
  adapterFor(instanceId: InstanceId): ProviderAdapter | null;
  /**
   * A capture past this deadline is recorded as failed and the queue moves on (07). 0 turns the
   * deadline off (tests on a manual clock that would otherwise jump past it during real I/O).
   */
  captureDeadlineMs?: number;
  /** The worktree location setting; null or absent is beside the project. */
  worktreeBaseDir?: () => string | null;
}

const asJobError = (error: unknown, fallback: ErrorCode): JobError => {
  if (error instanceof JobError) return error;
  if (error instanceof WorkspaceError) {
    const list = error.paths.length > 0 ? ` (${error.paths.slice(0, 20).join(", ")})` : "";
    return new JobError(error.code, `${error.message}${list}`);
  }
  const code = (error as { code?: unknown } | null)?.code;
  return new JobError(
    typeof code === "string" && code.includes("_") ? (code as ErrorCode) : fallback,
    error instanceof Error ? error.message : String(error),
  );
};

function withDeadline<T>(
  scheduler: Scheduler,
  promise: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  if (ms <= 0) return promise;
  let cancel = () => {};
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      cancel = scheduler.setTimeout(
        () => reject(new JobError("git_failed", `${what} took longer than ${ms / 1000} s.`)),
        ms,
      );
    }),
  ]).finally(() => cancel());
}

/** The directory a thread works in, or a job error when it has none. */
function directoryOf(deps: WorkspaceJobDeps, threadId: ThreadId): string {
  const thread = deps.engine.read.thread(threadId);
  const project = thread ? deps.engine.read.project(thread.projectId) : null;
  if (!thread || !project) throw new JobError("not_found", "The thread no longer exists.");
  if (thread.worktree && thread.worktree.state !== "ready") {
    throw new JobError("worktree_failed", "The thread's worktree is not ready.");
  }
  return threadDirectory(thread, project.rootPath);
}

/** checkpoint-capture: snapshot the thread's folder; failures are recorded, never fatal to runs. */
export function createCheckpointCaptureHandler(
  deps: WorkspaceJobDeps,
): JobHandler<"checkpoint-capture"> {
  return async ({ checkpointId, threadId }) => {
    const { engine } = deps;
    const checkpoint = engine.read.checkpoint(checkpointId);
    if (checkpoint?.status !== "pending") return;
    const thread = engine.read.thread(threadId);
    if (!thread) {
      record(deps, checkpointId, {
        kind: "failed",
        error: "The thread was deleted.",
        unavailable: true,
      });
      return;
    }
    const cwd = directoryOf(deps, threadId);
    const parent = engine.read.headCheckpoint(threadId);
    try {
      const result = await withDeadline(
        deps.scheduler,
        deps.workspace.capture({
          cwd,
          ref: checkpointRef(threadId, checkpointId),
          parentCommit: parent?.commit ?? null,
          message: checkpoint.runId ? `run ${checkpoint.runId}` : "baseline",
        }),
        deps.captureDeadlineMs ?? 60_000,
        "Saving the checkpoint",
      );
      record(
        deps,
        checkpointId,
        result
          ? {
              kind: "captured",
              commit: result.commit,
              tree: result.tree,
              parentId: parent?.id ?? null,
              skipped: result.skipped,
            }
          : { kind: "failed", error: "The project is not a git repository.", unavailable: true },
      );
    } catch (error) {
      throw asJobError(error, "git_failed");
    }
  };
}

function record(
  deps: WorkspaceJobDeps,
  checkpointId: CheckpointId,
  outcome: Extract<
    Parameters<WorkspaceJobDeps["engine"]["submit"]>[1],
    { type: "checkpoint.record" }
  >["payload"]["outcome"],
) {
  deps.engine.submit(deps.ids.next("command"), {
    type: "checkpoint.record",
    payload: { checkpointId, outcome },
  });
}

/**
 * rollback: every check that could refuse runs before anything changes. Then the provider rolls
 * back its conversation, then files are restored (07). A provider failure leaves everything as
 * it was.
 */
export function createRollbackHandler(deps: WorkspaceJobDeps): JobHandler<"rollback"> {
  return async ({ threadId, checkpointId, runIds, conversation, discardLocalChanges }) => {
    const { engine, workspace } = deps;
    const thread = engine.read.thread(threadId);
    if (!thread) throw new JobError("not_found", "No such thread.");
    // Null: the conversation only (decision 378).
    const target = checkpointId === null ? null : engine.read.checkpoint(checkpointId);
    if (checkpointId !== null && !target?.commit) {
      throw new JobError("checkpoint_missing", "Nothing to restore.");
    }
    if (engine.read.activeRun(threadId)) {
      throw new JobError("thread_busy", "A run started before the rollback could begin.");
    }
    const cwd = directoryOf(deps, threadId);
    if (target?.commit) {
      try {
        const head = engine.read.headCheckpoint(threadId);
        if (head?.commit && !discardLocalChanges) {
          const dirty = await workspace.changedSince(cwd, head.commit);
          if (dirty.length > 0) {
            throw new WorkspaceError(
              "dirty_worktree",
              "Files changed after the last checkpoint; confirm discarding them to roll back.",
              dirty,
            );
          }
        }
        await workspace.planRestore(cwd, target.commit);
      } catch (error) {
        throw asJobError(error, "git_failed");
      }
    }

    let nativeSessionId: string | null | undefined;
    if (conversation) {
      // Nothing may still be talking to the conversation being rewound.
      await deps.sessions.terminate(thread.instanceId, thread.id);
      const resumeRef = engine.read.nativeSession(thread.id, thread.instanceId);
      if (conversation.toTurnRef === null || resumeRef === null) {
        nativeSessionId = null;
      } else {
        const adapter = deps.adapterFor(thread.instanceId);
        if (!adapter?.rollbackConversation) {
          throw new JobError("capability_unsupported", "This provider cannot roll back.");
        }
        try {
          nativeSessionId = await adapter.rollbackConversation({
            cwd,
            resumeRef,
            toTurnRef: conversation.toTurnRef,
          });
        } catch (error) {
          throw new JobError(
            "rollback_provider_failed",
            `The provider could not roll back its conversation: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }

    let written = 0;
    let deleted = 0;
    let filesError: string | undefined;
    if (target?.commit) {
      try {
        const result = await workspace.restore(cwd, target.commit);
        written = result.written.length;
        deleted = result.deleted.length;
      } catch (error) {
        // The conversation already moved: record it, and say the files did not.
        if (!conversation) throw asJobError(error, "git_failed");
        filesError = error instanceof Error ? error.message : String(error);
        deps.logger.error("rollback restore failed after the provider rolled back", { threadId });
      }
    }
    engine.submit(deps.ids.next("command"), {
      type: "rollback.complete",
      payload: {
        threadId,
        checkpointId,
        runIds,
        ...(nativeSessionId === undefined ? {} : { nativeSessionId }),
        written,
        deleted,
        ...(filesError === undefined ? {} : { filesError }),
      },
    });
  };
}

/** worktree-create: a new branch and worktree next to the project, before the thread's first turn. */
export function createWorktreeCreateHandler(deps: WorkspaceJobDeps): JobHandler<"worktree-create"> {
  return async ({ threadId, branch, baseRef, orProjectFolder, folder }) => {
    const thread = deps.engine.read.thread(threadId);
    const project = thread ? deps.engine.read.project(thread.projectId) : null;
    if (thread?.worktree?.state !== "creating" || !project) return;
    try {
      const path =
        folder !== undefined
          ? await deps.workspace.createFolder({ parent: project.rootPath, name: folder })
          : await deps.workspace.createWorktree({
              projectRoot: project.rootPath,
              branch,
              baseRef,
              baseDir: deps.worktreeBaseDir?.() ?? null,
            });
      deps.engine.submit(deps.ids.next("command"), {
        type: "worktree.result",
        payload: { threadId, path },
      });
    } catch (error) {
      const failure = asJobError(error, "worktree_failed");
      // Only the default sent it to a worktree: a folder without git works where it is.
      if (orProjectFolder && failure.code === "not_a_git_repo") {
        deps.engine.submit(deps.ids.next("command"), {
          type: "worktree.result",
          payload: { threadId, projectFolder: true },
        });
        return;
      }
      throw failure;
    }
  };
}

/**
 * thread-cleanup: after a delete, end its session, drop its checkpoint refs and maybe its worktree.
 * Also after a thread left its "No project" folder for a project (`thread.move`): the session in
 * that folder ends, and the folder goes when asked.
 */
export function createThreadCleanupHandler(deps: WorkspaceJobDeps): JobHandler<"thread-cleanup"> {
  return async ({
    threadId,
    instanceId,
    projectRoot,
    worktreePath,
    removeWorktree,
    force,
    folder,
  }) => {
    await deps.sessions.terminate(instanceId, threadId);
    const cwd = worktreePath ?? projectRoot;
    await deps.workspace.deleteCheckpointRefs(cwd, threadId).catch((error: unknown) => {
      deps.logger.warn("could not delete checkpoint refs", { threadId, error });
    });
    if (removeWorktree && worktreePath) {
      try {
        if (folder) await deps.workspace.removeFolder({ parent: projectRoot, path: worktreePath });
        else await deps.workspace.removeWorktree({ projectRoot, path: worktreePath, force });
      } catch (error) {
        throw asJobError(error, "worktree_failed");
      }
    }
  };
}
