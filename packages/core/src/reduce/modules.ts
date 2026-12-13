import type { Reducer } from "./index.ts";

export const moduleReducers: {
  "module.saved": Reducer<"module.saved">;
  "module.renamed": Reducer<"module.renamed">;
  "module.removed": Reducer<"module.removed">;
} = {
  "module.saved": ({ module }, { write }) => {
    write.putCustomModule(module);
  },
  "module.renamed": ({ moduleId, name, at }, { write }) => {
    write.renameCustomModule(moduleId, name, at);
  },
  "module.removed": ({ moduleId }, { write }) => {
    write.deleteCustomModule(moduleId);
  },
};
