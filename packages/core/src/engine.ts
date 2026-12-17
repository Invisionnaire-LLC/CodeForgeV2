import type {
  CommandId,
  CommandResult,
  EventEnvelope,
  ItemId,
  RunId,
  ThreadId,
} from "@codeforge/contracts";
import type { Clock, IdGenerator, Logger } from "@codeforge/shared";
import {
  type DecidableCommand,
  type InstanceLookup,
  type NewEvent,
  NO_THREAD_DEFAULTS,
  type ThreadDefaults,
} from "./commands.ts";
import { decide } from "./decide/index.ts";
import type { EngineDb, ReadModel, Tx } from "./ports.ts";
import { reduce } from "./reduce/index.ts";
import { deriveThreadStatus } from "./status.ts";

export const EVENT_SCHEMA_VERSION = 1;

/** Unpersisted live text for an item, fanned out to viewers of its thread. */
export interface LiveDelta {
  threadId: ThreadId;
  itemId: ItemId;
  offset: number;
  text: string;
}

interface SubmitOptions {
  /** Store and honour a receipt for the command id. On for client commands. */
  receipt?: boolean;
}

export interface Engine {
  /** Decide and commit in one transaction, then publish. Synchronous. */
  submit(commandId: CommandId, command: DecidableCommand, options?: SubmitOptions): CommandResult;
  onEvents(listener: (events: readonly EventEnvelope[]) => void): () => void;
  onLive(listener: (delta: LiveDelta) => void): () => void;
  publishLive(delta: LiveDelta): void;
  /** A run showed it is at work with nothing to store or draw; only the watchdog listens. */
  onActivity(listener: (runId: RunId) => void): () => void;
  publishActivity(runId: RunId): void;
  /** Fires after a commit that inserted jobs. */
  onJobsQueued(listener: () => void): () => void;
  readonly read: ReadModel;
}

export interface EngineDeps {
  db: EngineDb;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
  instances: InstanceLookup;
  /** The server's defaults for new threads; none when absent (tests). */
  threadDefaults?: () => ThreadDefaults;
}

/**
 * Listeners see values in emit order, even when a listener commits a new command while it runs:
 * the nested emit is queued until every listener has seen the current value, so no subscriber
 * receives a later sequence before an earlier one.
 */
function createEmitter<T>(logger: Logger, name: string) {
  const listeners = new Set<(value: T) => void>();
  const queue: T[] = [];
  let emitting = false;
  return {
    on(listener: (value: T) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(value: T) {
      queue.push(value);
      if (emitting) return;
      emitting = true;
      try {
        while (queue.length > 0) {
          // `T` may be void (jobsQueued), so the queue's length decides, not the value.
          const next = queue.shift() as T;
          for (const listener of [...listeners]) {
            try {
              listener(next);
            } catch (error) {
              logger.error(`${name} listener failed`, { error });
            }
          }
        }
      } finally {
        emitting = false;
      }
    },
  };
}

export function createEngine(deps: EngineDeps): Engine {
  const { db, clock, ids, logger, instances } = deps;
  const events = createEmitter<readonly EventEnvelope[]>(logger, "events");
  const live = createEmitter<LiveDelta>(logger, "live");
  const activity = createEmitter<RunId>(logger, "activity");
  const jobsQueued = createEmitter<void>(logger, "jobs");

  function apply(tx: Tx, commandId: CommandId, ne: NewEvent, now: number): EventEnvelope {
    const envelope = tx.appendEvent({
      type: ne.event.type,
      schemaVersion: EVENT_SCHEMA_VERSION,
      occurredAt: now,
      commandId,
      projectId: ne.projectId,
      threadId: ne.threadId,
      runId: ne.runId,
      payload: ne.event.payload,
    });
    reduce(ne.event, now, ne.meta, tx);
    return envelope;
  }

  function commit(
    tx: Tx,
    commandId: CommandId,
    command: DecidableCommand,
    useReceipt: boolean,
  ): { result: CommandResult; published: EventEnvelope[]; jobs: number } {
    if (useReceipt) {
      const stored = tx.receipt(commandId);
      if (stored) return { result: stored, published: [], jobs: 0 };
    }
    const now = clock.now();
    const decision = decide(command, tx, {
      now,
      newId: (kind) => ids.next(kind),
      instances,
      threadDefaults: deps.threadDefaults?.() ?? NO_THREAD_DEFAULTS,
    });

    let result: CommandResult;
    const published: EventEnvelope[] = [];
    let jobs = 0;
    if (decision.kind === "reject") {
      result = {
        status: "rejected",
        commandId,
        error: { code: decision.code, message: decision.message },
      };
    } else if (decision.kind === "drop") {
      logger.debug("command dropped", { commandId, type: command.type, reason: decision.reason });
      result = { status: "accepted", commandId, createdIds: [] };
    } else {
      const touched = new Set<ThreadId>();
      for (const ne of decision.events) {
        published.push(apply(tx, commandId, ne, now));
        if (ne.threadId) touched.add(ne.threadId);
      }
      for (const threadId of touched) {
        const thread = tx.thread(threadId);
        if (!thread) continue;
        const status = deriveThreadStatus(tx, threadId);
        if (status === thread.status) continue;
        // Asks and settled runs want the user's eyes; starting to run does not (03, unread).
        const attention =
          status === "needs-input" ||
          ((thread.status === "running" || thread.status === "needs-input") &&
            (status === "idle" || status === "error"));
        published.push(
          apply(
            tx,
            commandId,
            {
              event: {
                type: "thread.statusChanged",
                payload: {
                  threadId,
                  status,
                  lastActivityAt: now,
                  ...(attention ? { attention } : {}),
                },
              },
              projectId: thread.projectId,
              threadId,
            },
            now,
          ),
        );
      }
      for (const job of decision.jobs) tx.insertJob(job, now);
      jobs = decision.jobs.length;
      const last = published.at(-1);
      result = {
        status: "accepted",
        commandId,
        ...(last ? { lastSequence: last.sequence } : {}),
        createdIds: decision.createdIds,
      };
    }
    if (useReceipt) tx.putReceipt(commandId, result, now);
    return { result, published, jobs };
  }

  return {
    read: db.read,
    submit(commandId, command, options = {}) {
      let outcome: ReturnType<typeof commit>;
      try {
        outcome = db.transaction((tx) => commit(tx, commandId, command, options.receipt === true));
      } catch (error) {
        logger.error("commit failed", { commandId, type: command.type, error });
        return {
          status: "rejected",
          commandId,
          error: { code: "internal", message: "Something went wrong." },
        };
      }
      // Strictly after commit: a subscriber never sees an event that was rolled back.
      if (outcome.published.length > 0) events.emit(outcome.published);
      if (outcome.jobs > 0) jobsQueued.emit();
      return outcome.result;
    },
    onEvents: events.on,
    onLive: live.on,
    publishLive: live.emit,
    onActivity: activity.on,
    publishActivity: activity.emit,
    onJobsQueued: jobsQueued.on,
  };
}
