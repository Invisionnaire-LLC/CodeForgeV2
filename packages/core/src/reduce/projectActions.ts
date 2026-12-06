import type { Reducer } from "./index.ts";

export const projectActionReducers: {
  "projectAction.created": Reducer<"projectAction.created">;
  "projectAction.updated": Reducer<"projectAction.updated">;
  "projectAction.reordered": Reducer<"projectAction.reordered">;
  "projectAction.deleted": Reducer<"projectAction.deleted">;
} = {
  "projectAction.created": ({ action }, { write }) => {
    write.insertProjectAction(action);
  },
  "projectAction.updated": ({ actionId, patch }, { write }) => {
    write.updateProjectAction(
      actionId,
      Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    );
  },
  "projectAction.reordered": ({ orderedActionIds }, { write }) => {
    orderedActionIds.forEach((id, index) => {
      write.updateProjectAction(id, { sortOrder: index + 1 });
    });
  },
  "projectAction.deleted": ({ actionId }, { write }) => {
    write.deleteProjectAction(actionId);
  },
};
