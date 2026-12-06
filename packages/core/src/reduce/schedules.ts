import type { Reducer } from "./index.ts";

export const scheduleReducers: {
  "schedule.created": Reducer<"schedule.created">;
  "schedule.updated": Reducer<"schedule.updated">;
  "schedule.deleted": Reducer<"schedule.deleted">;
  "schedule.fired": Reducer<"schedule.fired">;
} = {
  "schedule.created": ({ schedule }, { write }) => {
    write.insertSchedule(schedule);
  },
  "schedule.updated": ({ scheduleId, patch }, { write }) => {
    write.updateSchedule(
      scheduleId,
      Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    );
  },
  "schedule.deleted": ({ scheduleId }, { write }) => {
    write.deleteSchedule(scheduleId);
  },
  "schedule.fired": ({ scheduleId, at, threadId, error, nextRunAt, enabled }, { write }) => {
    write.updateSchedule(scheduleId, {
      lastRunAt: at,
      ...(threadId ? { lastThreadId: threadId } : {}),
      lastError: error,
      nextRunAt,
      enabled,
    });
  },
};
