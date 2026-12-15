import type { Reducer } from "./index.ts";

export const runReducers: {
  "run.queued": Reducer<"run.queued">;
  "run.attemptStarted": Reducer<"run.attemptStarted">;
  "run.started": Reducer<"run.started">;
  "run.startupChanged": Reducer<"run.startupChanged">;
  "run.waiting": Reducer<"run.waiting">;
  "run.resumed": Reducer<"run.resumed">;
  "run.stopRequested": Reducer<"run.stopRequested">;
  "run.completed": Reducer<"run.completed">;
  "run.failed": Reducer<"run.failed">;
  "run.interrupted": Reducer<"run.interrupted">;
  "run.dequeued": Reducer<"run.dequeued">;
  "run.retried": Reducer<"run.retried">;
  "run.retryScheduled": Reducer<"run.retryScheduled">;
  "run.retryUnscheduled": Reducer<"run.retryUnscheduled">;
  "run.recovering": Reducer<"run.recovering">;
  "message.steered": Reducer<"message.steered">;
  "run.rolledBack": Reducer<"run.rolledBack">;
} = {
  "run.rolledBack": ({ runIds, rolledBackAt }, { write }) => {
    for (const runId of runIds) write.updateRun(runId, { rolledBackAt });
  },
  "run.dequeued": ({ runId }, { write }) => {
    write.deleteRun(runId);
  },
  "run.retried": ({ runId }, { write }) => {
    write.updateRun(runId, {
      status: "queued",
      endedAt: null,
      failure: null,
      stopRequestedAt: null,
      recoveries: 0,
      retryAt: null,
    });
  },
  "run.retryScheduled": ({ runId, at }, { write }) => {
    write.updateRun(runId, { retryAt: at });
  },
  "run.retryUnscheduled": ({ runId }, { write }) => {
    write.updateRun(runId, { retryAt: null });
  },
  "run.recovering": ({ runId, recoveries }, { write }) => {
    write.updateRun(runId, { status: "queued", recoveries });
  },
  "message.steered": ({ message, state }, { write }) => {
    if (state === "pending") {
      write.insertMessage(message);
      for (const a of message.attachments) write.linkAttachment(a.id, message.id);
    } else write.updateMessage(message.id, { runId: message.runId, steer: message.steer });
  },
  "run.queued": ({ run, message }, { write }) => {
    write.insertRun(run);
    if (message) {
      write.insertMessage(message);
      for (const a of message.attachments) write.linkAttachment(a.id, message.id);
    }
    write.updateThread(run.threadId, { lastActivityAt: run.createdAt, updatedAt: run.createdAt });
  },
  "run.attemptStarted": ({ runId, attempt }, { write }) => {
    // A step the last attempt reported is not this attempt's.
    write.updateRun(runId, { status: "starting", attempt, startup: null });
  },
  "run.startupChanged": ({ runId, startup }, { write }) => {
    write.updateRun(runId, { startup });
  },
  "run.started": ({ runId, startedAt }, { write }) => {
    write.updateRun(runId, { status: "running", startedAt });
  },
  "run.waiting": ({ runId }, { write }) => {
    write.updateRun(runId, { status: "waiting" });
  },
  "run.resumed": ({ runId }, { write }) => {
    write.updateRun(runId, { status: "running" });
  },
  "run.stopRequested": ({ runId, requestedAt }, { write }) => {
    write.updateRun(runId, { stopRequestedAt: requestedAt });
  },
  "run.completed": ({ runId, endedAt, failure }, { meta, write }) => {
    write.updateRun(runId, { status: "completed", endedAt, failure });
    if (meta.nativeRef) write.setRunNativeTurnRef(runId, meta.nativeRef);
  },
  "run.failed": ({ runId, endedAt, failure }, { meta, write }) => {
    write.updateRun(runId, { status: "failed", endedAt, failure });
    if (meta.nativeRef) write.setRunNativeTurnRef(runId, meta.nativeRef);
  },
  "run.interrupted": ({ runId, endedAt, failure }, { meta, write }) => {
    write.updateRun(runId, { status: "interrupted", endedAt, failure });
    if (meta.nativeRef) write.setRunNativeTurnRef(runId, meta.nativeRef);
  },
};
