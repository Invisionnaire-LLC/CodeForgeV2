import type { Reducer } from "./index.ts";

export const checkpointReducers: {
  "checkpoint.pending": Reducer<"checkpoint.pending">;
  "checkpoint.captured": Reducer<"checkpoint.captured">;
  "checkpoint.failed": Reducer<"checkpoint.failed">;
  "checkpoint.restored": Reducer<"checkpoint.restored">;
} = {
  "checkpoint.pending": ({ checkpoint }, { write }) => {
    write.insertCheckpoint({ ...checkpoint, parentId: null, commit: null, tree: null });
    if (checkpoint.runId) write.updateRun(checkpoint.runId, { checkpointState: "pending" });
  },
  "checkpoint.captured": (
    { checkpointId, threadId, runId, parentId, commit, tree, skipped },
    { write },
  ) => {
    write.updateCheckpoint(checkpointId, { status: "captured", parentId, commit, tree, skipped });
    if (runId) write.updateRun(runId, { checkpointState: "captured" });
    write.setHeadCheckpoint(threadId, checkpointId);
  },
  "checkpoint.failed": ({ checkpointId, runId, error, unavailable }, { write }) => {
    write.updateCheckpoint(checkpointId, {
      status: unavailable ? "unavailable" : "failed",
      error,
    });
    if (runId) write.updateRun(runId, { checkpointState: unavailable ? "none" : "failed" });
  },
  "checkpoint.restored": ({ checkpointId, threadId }, { write }) => {
    write.setHeadCheckpoint(threadId, checkpointId);
  },
};
