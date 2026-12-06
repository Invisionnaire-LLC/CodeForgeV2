import type { Reducer } from "./index.ts";

export const itemReducers: {
  "item.opened": Reducer<"item.opened">;
  "item.updated": Reducer<"item.updated">;
  "item.closed": Reducer<"item.closed">;
} = {
  "item.opened": ({ item }, { meta, write }) => {
    write.insertItem({ ...item, nativeRef: meta.nativeRef ?? null });
  },
  "item.updated": ({ itemId, status, payload }, { write }) => {
    write.updateItem(itemId, { status, payload });
  },
  "item.closed": ({ itemId, status, endedAt, payload }, { write }) => {
    write.updateItem(itemId, { status, endedAt, payload });
  },
};
