import type { Reducer } from "./index.ts";

export const threadReducers: {
  "thread.created": Reducer<"thread.created">;
  "thread.renamed": Reducer<"thread.renamed">;
  "thread.archived": Reducer<"thread.archived">;
  "thread.statusChanged": Reducer<"thread.statusChanged">;
  "thread.read": Reducer<"thread.read">;
  "thread.pinned": Reducer<"thread.pinned">;
  "thread.settled": Reducer<"thread.settled">;
  "thread.previewChanged": Reducer<"thread.previewChanged">;
  "thread.queuePaused": Reducer<"thread.queuePaused">;
  "thread.queueResumed": Reducer<"thread.queueResumed">;
  "session.updated": Reducer<"session.updated">;
  "thread.deleted": Reducer<"thread.deleted">;
  "thread.worktreeUpdated": Reducer<"thread.worktreeUpdated">;
  "thread.projectChanged": Reducer<"thread.projectChanged">;
  "thread.modelChanged": Reducer<"thread.modelChanged">;
  "thread.runtimeModeChanged": Reducer<"thread.runtimeModeChanged">;
  "thread.instanceChanged": Reducer<"thread.instanceChanged">;
  "thread.handoffDone": Reducer<"thread.handoffDone">;
  "thread.contextUpdated": Reducer<"thread.contextUpdated">;
} = {
  "thread.modelChanged": ({ threadId, modelSelection }, { at, write }) => {
    write.updateThread(threadId, { modelSelection, updatedAt: at });
  },
  "thread.runtimeModeChanged": ({ threadId, runtimeMode }, { at, write }) => {
    write.updateThread(threadId, { runtimeMode, updatedAt: at });
  },
  "thread.instanceChanged": ({ threadId, instanceId, handoff, modelSelection }, { at, write }) => {
    write.updateThread(threadId, {
      instanceId,
      modelSelection,
      handoffPending: handoff,
      // A new conversation starts empty; the meter fills again from its first report.
      ...(handoff ? { context: null } : {}),
      updatedAt: at,
    });
  },
  "thread.handoffDone": ({ threadId }, { write }) => {
    write.updateThread(threadId, { handoffPending: false });
  },
  "thread.previewChanged": ({ threadId, url }, { write }) => {
    write.updateThread(threadId, { previewUrl: url });
  },
  "thread.contextUpdated": ({ threadId, context }, { write }) => {
    write.updateThread(threadId, { context });
  },
  "thread.deleted": ({ threadId, deletedAt }, { write }) => {
    write.markThreadDeleted(threadId, deletedAt);
  },
  "thread.worktreeUpdated": ({ threadId, worktree }, { at, write }) => {
    write.updateThread(threadId, { worktree, updatedAt: at });
  },
  "thread.projectChanged": ({ threadId, projectId, worktree, handoff }, { at, write }) => {
    write.updateThread(threadId, {
      projectId,
      worktree,
      // A new conversation starts empty, as when the account changes.
      ...(handoff ? { handoffPending: true, context: null } : {}),
      updatedAt: at,
    });
    write.moveThreadSchedules(threadId, projectId);
  },
  "thread.queuePaused": ({ threadId }, { at, write }) => {
    write.updateThread(threadId, { queuePaused: true, updatedAt: at });
  },
  "thread.queueResumed": ({ threadId }, { at, write }) => {
    write.updateThread(threadId, { queuePaused: false, updatedAt: at });
  },
  "session.updated": ({ threadId, instanceId, nativeSessionId }, { write }) => {
    if (nativeSessionId === null) write.clearNativeSession(threadId, instanceId);
    else write.setNativeSession(threadId, instanceId, nativeSessionId);
  },
  "thread.created": ({ thread }, { write }) => {
    write.insertThread(thread);
  },
  "thread.renamed": ({ threadId, title, source }, { at, write }) => {
    write.updateThread(threadId, { title, titleSource: source ?? "user", updatedAt: at });
  },
  "thread.archived": ({ threadId, archivedAt }, { write }) => {
    write.updateThread(threadId, { archivedAt, updatedAt: archivedAt });
  },
  "thread.statusChanged": ({ threadId, status, lastActivityAt, attention }, { at, write }) => {
    write.updateThread(threadId, {
      status,
      lastActivityAt,
      updatedAt: at,
      ...(attention ? { attentionAt: at } : {}),
    });
  },
  "thread.read": ({ threadId, at }, { write }) => {
    write.updateThread(threadId, { lastReadAt: at });
  },
  "thread.pinned": ({ threadId, pinned }, { write }) => {
    write.updateThread(threadId, { pinned });
  },
  "thread.settled": ({ threadId, settledAt }, { write }) => {
    write.updateThread(threadId, { settledAt });
  },
};
