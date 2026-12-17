import type { ItemId, RunId, ThreadId } from "@codeforge/contracts";
import type { Cancel, IdGenerator, Logger, Scheduler } from "@codeforge/shared";
import type { AdapterEvent } from "./adapter.ts";
import type { Engine } from "./engine.ts";

export interface BatchCommitterDeps {
  engine: Engine;
  scheduler: Scheduler;
  ids: IdGenerator;
  logger: Logger;
  /** How long streamed text may wait before it is committed. */
  windowMs: number;
}

export interface BatchCommitter {
  accept(threadId: ThreadId, event: AdapterEvent): void;
  flushAll(): void;
}

interface RunBuffer {
  threadId: ThreadId;
  runId: RunId;
  attempt: number;
  pending: AdapterEvent[];
  texts: Map<string, string>;
  itemIds: Map<string, ItemId>;
  cancelFlush: Cancel | null;
}

/**
 * Adapter events reach the database in batches, never one transaction per delta. Text deltas
 * fan out live to viewers right away and are folded into one item update per window; anything
 * structural (an item opening or closing, a turn ending) flushes immediately so ordering and
 * item ids are settled before more text arrives.
 */
export function createBatchCommitter(deps: BatchCommitterDeps): BatchCommitter {
  const { engine, scheduler, ids, logger, windowMs } = deps;
  const buffers = new Map<string, RunBuffer>();

  function bufferFor(threadId: ThreadId, runId: RunId, attempt: number): RunBuffer {
    const key = `${runId}#${attempt}`;
    let buffer = buffers.get(key);
    if (!buffer) {
      buffer = {
        threadId,
        runId,
        attempt,
        pending: [],
        texts: new Map(),
        itemIds: new Map(),
        cancelFlush: null,
      };
      buffers.set(key, buffer);
    }
    return buffer;
  }

  function itemIdFor(buffer: RunBuffer, nativeRef: string): ItemId | null {
    const known = buffer.itemIds.get(nativeRef);
    if (known) return known;
    const stored = engine.read.itemByNativeRef(buffer.runId, nativeRef);
    if (stored) buffer.itemIds.set(nativeRef, stored.id);
    return stored?.id ?? null;
  }

  function flush(buffer: RunBuffer) {
    buffer.cancelFlush?.();
    buffer.cancelFlush = null;
    if (buffer.pending.length === 0) return;
    const events = buffer.pending;
    buffer.pending = [];
    const result = engine.submit(ids.next("command"), {
      type: "adapter.report",
      payload: { runId: buffer.runId, attempt: buffer.attempt, events },
    });
    if (result.status === "rejected") {
      logger.error("adapter report rejected", { runId: buffer.runId, code: result.error.code });
    }
    const ended = events.some(
      (e) =>
        (e.type === "turn-updated" && e.phase !== "started") || (e.type === "error" && e.fatal),
    );
    if (ended) buffers.delete(`${buffer.runId}#${buffer.attempt}`);
  }

  function scheduleFlush(buffer: RunBuffer) {
    if (buffer.cancelFlush) return;
    buffer.cancelFlush = scheduler.setTimeout(() => flush(buffer), windowMs);
  }

  return {
    accept(threadId, event) {
      if (event.type === "activity") {
        engine.publishActivity(event.runId);
        return;
      }
      const buffer = bufferFor(threadId, event.runId, event.attempt);
      if (event.type === "output-delta") {
        const before = buffer.texts.get(event.nativeRef) ?? "";
        const text = before + event.text;
        buffer.texts.set(event.nativeRef, text);
        const itemId = itemIdFor(buffer, event.nativeRef);
        if (itemId) {
          engine.publishLive({ threadId, itemId, offset: before.length, text: event.text });
        }
        const last = buffer.pending.at(-1);
        if (
          last?.type === "item-updated" &&
          last.nativeRef === event.nativeRef &&
          last.status === "running"
        ) {
          last.payload = { ...last.payload, text };
        } else {
          buffer.pending.push({
            type: "item-updated",
            runId: event.runId,
            attempt: event.attempt,
            nativeRef: event.nativeRef,
            status: "running",
            payload: { text },
          });
        }
        scheduleFlush(buffer);
        return;
      }
      if (event.type === "item-updated" && typeof event.payload?.text === "string") {
        buffer.texts.set(event.nativeRef, event.payload.text);
      }
      buffer.pending.push(event);
      flush(buffer);
    },
    flushAll() {
      for (const buffer of [...buffers.values()]) flush(buffer);
    },
  };
}
