import type { CommandPayload, ThreadBinding, ThreadId } from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  reject,
  type ThreadPromoteChecked,
} from "../commands.ts";
import type { NewJob, ReadModel } from "../ports.ts";
import { resolveNewThread } from "./newThread.ts";

export function decideThreadCreate(
  payload: CommandPayload<"thread.create">,
  read: ReadModel,
  ctx: DecideContext,
  /** For a thread an agent starts (decision 381): a worktree of its own, and who started it. */
  spawn: { parentThreadId: ThreadId } | null = null,
): Decision {
  const project = read.project(payload.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  const resolved = resolveNewThread({
    payload,
    project,
    defaults: ctx.threadDefaults,
    instances: ctx.instances,
    now: ctx.now,
  });
  const instanceId = resolved.instanceId;
  const instance = ctx.instances.get(instanceId);
  if (!instance) return reject("not_found", "No such provider.");
  if (!instance.enabled || !instance.available) {
    return reject("instance_disabled", "That provider is not available.");
  }
  const id = ctx.newId("thread");
  // Asked for, or the default's: a default gets a branch of its own, named after the thread.
  const binding: ThreadBinding =
    payload.binding ??
    (resolved.startIn === "worktree" || spawn
      ? { kind: "new-worktree", branchName: `codeforge/${id.slice(-8)}` }
      : { kind: "project-root" });
  // A thread without a project gets a folder of its own, whatever binding was asked for: the
  // project's root only holds those folders.
  const folder = project.scratch
    ? `${new Date(ctx.now).toISOString().slice(0, 10)}-${id.slice(-8)}`
    : null;
  const jobs: NewJob[] =
    folder !== null
      ? [
          {
            id: ctx.newId("job"),
            type: "worktree-create",
            threadId: id,
            payload: { threadId: id, branch: "", baseRef: null, folder },
          },
        ]
      : binding.kind === "new-worktree"
        ? [
            {
              id: ctx.newId("job"),
              type: "worktree-create",
              threadId: id,
              payload: {
                threadId: id,
                branch: binding.branchName,
                baseRef: binding.baseRef ?? null,
                ...(payload.binding ? {} : { orProjectFolder: true }),
              },
            },
          ]
        : [];
  return accept(
    [
      {
        event: {
          type: "thread.created",
          payload: {
            thread: {
              id,
              projectId: project.id,
              title: payload.title ?? "New thread",
              instanceId,
              runtimeMode: resolved.runtimeMode,
              interactionMode: "normal",
              status: "idle",
              archivedAt: null,
              pinned: false,
              settledAt: null,
              queuePaused: false,
              worktree:
                folder !== null
                  ? { path: "", branch: "", state: "creating" }
                  : binding.kind === "new-worktree"
                    ? { path: "", branch: binding.branchName, state: "creating" }
                    : null,
              modelSelection: resolved.modelSelection,
              context: null,
              handoffPending: false,
              previewUrl: null,
              attentionAt: null,
              lastReadAt: null,
              titleSource: payload.title ? "user" : "default",
              parentThreadId: spawn?.parentThreadId ?? null,
              lastActivityAt: ctx.now,
              createdAt: ctx.now,
              updatedAt: ctx.now,
            },
          },
        },
        projectId: project.id,
        threadId: id,
      },
    ],
    // The worktree is created first in the thread's lane, so turns wait for it.
    jobs,
    [id],
  );
}

/**
 * Clears a thread away (decision 364): archived, as a removed project's threads are. Its history
 * stays in the database and nothing on disk is touched. A thread at work, or with a turn waiting,
 * is left alone.
 */
export function decideThreadArchive(
  payload: CommandPayload<"thread.archive">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (thread.archivedAt !== null) return accept([]);
  if (read.activeRun(thread.id) || read.nextQueuedRun(thread.id)) {
    return reject("thread_busy", "Stop the running turn first.");
  }
  return accept([
    {
      event: { type: "thread.archived", payload: { threadId: thread.id, archivedAt: ctx.now } },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

/**
 * Delete a thread. Its queued runs go with it; an active run must be stopped first. The worktree
 * is removed only when asked and when no other thread (archived ones included) still uses it; the
 * server checked for uncommitted changes before this command (`dirty_worktree`).
 */
export function decideThreadDelete(
  payload: CommandPayload<"thread.delete">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (read.activeRun(thread.id)) return reject("thread_busy", "Stop the running turn first.");
  const project = read.project(thread.projectId);
  const worktreePath = thread.worktree?.path || null;
  const shared =
    worktreePath !== null && read.threadsUsingWorktree(worktreePath).some((t) => t !== thread.id);
  return accept(
    [
      {
        event: { type: "thread.deleted", payload: { threadId: thread.id, deletedAt: ctx.now } },
        projectId: thread.projectId,
        threadId: thread.id,
      },
    ],
    [
      {
        id: ctx.newId("job"),
        type: "thread-cleanup",
        threadId: thread.id,
        payload: {
          threadId: thread.id,
          instanceId: thread.instanceId,
          projectRoot: project?.rootPath ?? "",
          worktreePath,
          removeWorktree: payload.removeWorktree && worktreePath !== null && !shared,
          force: payload.force,
          ...(project?.scratch ? { folder: true } : {}),
        },
      },
    ],
  );
}

/**
 * A thread of "No project" becomes a project: a new project rooted at the thread's folder, and
 * the thread moves into it and works in its root. The server checked the folder first.
 */
export function decideThreadPromote(
  payload: ThreadPromoteChecked["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const from = read.project(thread.projectId);
  if (!from?.scratch || thread.worktree?.state !== "ready") {
    return reject("validation_failed", "Only a thread without a project can become one.");
  }
  if (read.activeRun(thread.id) || read.nextQueuedRun(thread.id)) {
    return reject("thread_busy", "Wait for the thread to finish first.");
  }
  if (payload.pathCheck === "missing") {
    return reject("path_not_found", "The thread's folder does not exist.");
  }
  if (payload.pathCheck === "not-directory") {
    return reject("path_not_directory", "That path is a file, not a folder.");
  }
  if (read.activeProjectByRootKey(payload.rootKey)) {
    return reject("project_exists", "That folder is already a project.");
  }
  const projectId = ctx.newId("project");
  return accept(
    [
      {
        event: {
          type: "project.created",
          payload: {
            project: {
              id: projectId,
              name: payload.name,
              rootPath: payload.rootPath,
              sortOrder: read.maxProjectSortOrder() + 1,
              defaultInstanceId: null,
              board: null,
              threadDefaults: null,
              scratch: false,
              createdAt: ctx.now,
              updatedAt: ctx.now,
            },
          },
        },
        projectId,
        meta: { rootKey: payload.rootKey },
      },
      {
        event: {
          type: "thread.projectChanged",
          payload: { threadId: thread.id, projectId, worktree: null, handoff: false },
        },
        projectId,
        threadId: thread.id,
      },
    ],
    [],
    [projectId],
  );
}

/**
 * A thread of "No project" moves into an existing project. Its folder changes to the project's,
 * so the session in the old folder is ended and the next turn starts a new conversation with a
 * summary. The old folder stays on disk unless the command says to delete it.
 */
export function decideThreadMove(
  payload: CommandPayload<"thread.move">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const from = read.project(thread.projectId);
  if (!from?.scratch || thread.worktree?.state !== "ready") {
    return reject("validation_failed", "Only a thread without a project can move to one.");
  }
  const to = read.project(payload.projectId);
  if (!to || to.removedAt !== null) return reject("not_found", "No such project.");
  if (to.scratch) return reject("validation_failed", "The thread has no project already.");
  if (read.activeRun(thread.id) || read.nextQueuedRun(thread.id)) {
    return reject("thread_busy", "Wait for the thread to finish first.");
  }
  return accept(
    [
      {
        event: {
          type: "thread.projectChanged",
          payload: { threadId: thread.id, projectId: to.id, worktree: null, handoff: true },
        },
        projectId: to.id,
        threadId: thread.id,
      },
    ],
    [
      // The thread lives on: this only ends the session left in the old folder, and deletes
      // that folder when asked. It runs in the thread's lane, before its next turn.
      {
        id: ctx.newId("job"),
        type: "thread-cleanup",
        threadId: thread.id,
        payload: {
          threadId: thread.id,
          instanceId: thread.instanceId,
          projectRoot: from.rootPath,
          worktreePath: thread.worktree.path,
          removeWorktree: payload.removeFolder,
          force: false,
          folder: true,
        },
      },
    ],
  );
}

/** Read once shown; idempotent, and a read never moves backwards (03, unread). */
export function decideThreadMarkRead(
  payload: CommandPayload<"thread.markRead">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (thread.attentionAt === null || (thread.lastReadAt ?? 0) >= thread.attentionAt) {
    return accept([]);
  }
  return accept([
    {
      event: {
        type: "thread.read",
        payload: { threadId: thread.id, at: Math.max(ctx.now, thread.attentionAt) },
      },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

export function decideThreadSetPreview(
  payload: CommandPayload<"thread.setPreview">,
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (thread.previewUrl === payload.url) return accept([]);
  return accept([
    {
      event: {
        type: "thread.previewChanged",
        payload: { threadId: thread.id, url: payload.url },
      },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

export function decideThreadSetPinned(
  payload: CommandPayload<"thread.setPinned">,
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (thread.pinned === payload.pinned) return accept([]);
  return accept([
    {
      event: { type: "thread.pinned", payload: { threadId: thread.id, pinned: payload.pinned } },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

/** Putting a thread away as done, or bringing it back (decision 214). */
export function decideThreadSetSettled(
  payload: CommandPayload<"thread.setSettled">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if ((thread.settledAt !== null) === payload.settled) return accept([]);
  return accept([
    {
      event: {
        type: "thread.settled",
        payload: { threadId: thread.id, settledAt: payload.settled ? ctx.now : null },
      },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

/** Marks finished subagents as cleared; one still at work, left running too, stays. */
export function decideThreadClearSubagents(
  payload: CommandPayload<"thread.clearSubagents">,
  read: ReadModel,
): Decision {
  if (!read.thread(payload.threadId)) return reject("not_found", "No such thread.");
  return accept(
    read
      .subagentItems(payload.threadId)
      .filter(
        (item) =>
          (payload.itemId === undefined || item.id === payload.itemId) &&
          item.status !== "running" &&
          item.payload.leftRunning !== true &&
          item.payload.cleared !== true,
      )
      .map((item) => ({
        event: {
          type: "item.updated",
          payload: {
            itemId: item.id,
            threadId: item.threadId,
            status: item.status,
            payload: { ...item.payload, cleared: true },
          },
        },
        threadId: item.threadId,
        runId: item.runId,
      })),
  );
}

export function decideThreadRename(
  payload: CommandPayload<"thread.rename">,
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  return accept([
    {
      event: {
        type: "thread.renamed",
        payload: { threadId: thread.id, title: payload.title, source: "user" },
      },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}
