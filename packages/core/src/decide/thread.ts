import type { CommandPayload, ThreadBinding } from "@codeforge/contracts";
import { accept, type DecideContext, type Decision, reject } from "../commands.ts";
import type { NewJob, ReadModel } from "../ports.ts";
import { resolveNewThread } from "./newThread.ts";

export function decideThreadCreate(
  payload: CommandPayload<"thread.create">,
  read: ReadModel,
  ctx: DecideContext,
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
    (resolved.startIn === "worktree"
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
