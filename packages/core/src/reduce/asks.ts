import type { AskStatus, EventOf } from "@codeforge/contracts";
import type { ProjectionWriter } from "../ports.ts";
import type { Reducer } from "./index.ts";

type Closed = EventOf<"ask.resolved">["payload"];

const close =
  (status: AskStatus) =>
  ({ askId, answer, resolvedAt }: Closed, { write }: { write: ProjectionWriter }) => {
    write.updateAsk(askId, { status, answer, resolvedAt });
  };

export const askReducers: {
  "ask.opened": Reducer<"ask.opened">;
  "ask.resolved": Reducer<"ask.resolved">;
  "ask.declined": Reducer<"ask.declined">;
  "ask.withdrawn": Reducer<"ask.withdrawn">;
  "ask.dismissed": Reducer<"ask.dismissed">;
} = {
  "ask.opened": ({ ask }, { meta, write }) => {
    write.insertAsk({ ...ask, nativeRef: meta.nativeRef ?? ask.id });
  },
  "ask.resolved": close("answered"),
  "ask.declined": close("declined"),
  "ask.withdrawn": close("withdrawn"),
  "ask.dismissed": close("dismissed"),
};
