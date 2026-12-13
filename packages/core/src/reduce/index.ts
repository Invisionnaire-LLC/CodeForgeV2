import type { DomainEvent, DomainEventType, EventOf } from "@codeforge/contracts";
import type { NewEvent } from "../commands.ts";
import type { ProjectionWriter } from "../ports.ts";
import { askReducers } from "./asks.ts";
import { checkpointReducers } from "./checkpoints.ts";
import { instanceReducers } from "./instances.ts";
import { itemReducers } from "./items.ts";
import { moduleReducers } from "./modules.ts";
import { projectActionReducers } from "./projectActions.ts";
import { projectReducers } from "./projects.ts";
import { runReducers } from "./runs.ts";
import { scheduleReducers } from "./schedules.ts";
import { themeReducers } from "./themes.ts";
import { threadReducers } from "./threads.ts";

export type Reducer<T extends DomainEventType> = (
  event: EventOf<T>["payload"],
  context: { at: number; meta: NonNullable<NewEvent["meta"]>; write: ProjectionWriter },
) => void;

type ReducerTable = { [T in DomainEventType]: Reducer<T> };

/** Exactly one reducer per event type; the table type makes a missing one a compile error. */
const reducers: ReducerTable = {
  ...projectReducers,
  ...threadReducers,
  ...runReducers,
  ...itemReducers,
  ...askReducers,
  ...checkpointReducers,
  ...instanceReducers,
  ...projectActionReducers,
  ...scheduleReducers,
  ...themeReducers,
  ...moduleReducers,
};

export function reduce(
  event: DomainEvent,
  at: number,
  meta: NewEvent["meta"],
  write: ProjectionWriter,
): void {
  const reducer = reducers[event.type] as Reducer<typeof event.type>;
  reducer(event.payload, { at, meta: meta ?? {}, write });
}
