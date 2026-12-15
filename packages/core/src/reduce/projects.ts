import type { Reducer } from "./index.ts";

export const projectReducers: {
  "project.created": Reducer<"project.created">;
  "project.renamed": Reducer<"project.renamed">;
  "project.removed": Reducer<"project.removed">;
  "project.defaultInstanceChanged": Reducer<"project.defaultInstanceChanged">;
  "project.threadDefaultsChanged": Reducer<"project.threadDefaultsChanged">;
  "project.boardChanged": Reducer<"project.boardChanged">;
  "project.relocated": Reducer<"project.relocated">;
} = {
  "project.relocated": ({ projectId, rootPath, handoffThreadIds }, { at, meta, write }) => {
    write.updateProject(projectId, { rootPath, rootKey: meta.rootKey ?? rootPath, updatedAt: at });
    for (const threadId of handoffThreadIds) write.updateThread(threadId, { handoffPending: true });
  },
  "project.defaultInstanceChanged": ({ projectId, instanceId }, { at, write }) => {
    write.updateProject(projectId, { defaultInstanceId: instanceId, updatedAt: at });
  },
  "project.threadDefaultsChanged": ({ projectId, instanceId, threadDefaults }, { at, write }) => {
    write.updateProject(projectId, {
      defaultInstanceId: instanceId,
      threadDefaults,
      updatedAt: at,
    });
  },
  "project.boardChanged": ({ projectId, board }, { at, write }) => {
    write.updateProject(projectId, { board, updatedAt: at });
  },
  "project.created": ({ project }, { meta, write }) => {
    write.insertProject({ ...project, rootKey: meta.rootKey ?? project.rootPath, removedAt: null });
  },
  "project.renamed": ({ projectId, name }, { at, write }) => {
    write.updateProject(projectId, { name, updatedAt: at });
  },
  "project.removed": ({ projectId, removedAt }, { write }) => {
    write.updateProject(projectId, { removedAt, updatedAt: removedAt });
  },
};
