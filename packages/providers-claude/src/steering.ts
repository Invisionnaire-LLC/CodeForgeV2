import type { AdapterEvent, TurnRef } from "@codeforge/core";
import type { Translator } from "./translate.ts";

type Content = unknown;

export interface SteeringDeps {
  translator: Pick<Translator, "activeTurn" | "continueTurn">;
  emit(events: AdapterEvent[]): void;
  /** Writes a user message to the CLI under this uuid. */
  send(uuid: string, content: Content): void;
}

/** The CLI reports what becomes of each message it is sent. */
const LIFECYCLE = "msg_lifecycle_v1";

const isEnd = (event: AdapterEvent) => event.type === "turn-updated" && event.phase !== "started";

/**
 * Messages sent into the running turn (decision 336). The CLI takes one up between two model
 * calls and says so with a `command_lifecycle` message. One that came too late for that runs as a
 * turn of its own right after the result, with no moment in between to take it back: the turn's
 * end is therefore held until the CLI starts the message, and the same run goes on with it.
 */
export function createSteering({ translator, emit, send }: SteeringDeps) {
  /** Sent and not read yet: the CLI's uuid to the message and its turn. */
  const unread = new Map<string, { messageId: string; turn: TurnRef }>();
  /** Asked for before the CLI said what it can do. */
  let early: { messageId: string; turn: TurnRef; content: Content }[] = [];
  /** Whether the CLI reports a message's lifecycle; null until it has said. */
  let supported: boolean | null = null;
  /** The end of a turn that an unread message will continue. */
  let held: AdapterEvent[] = [];
  let stopping = false;

  const release = () => {
    const events = held;
    held = [];
    emit(events);
  };
  const deliver = (turn: TurnRef, messageId: string, content: Content) => {
    const uuid = crypto.randomUUID();
    unread.set(uuid, { messageId, turn });
    send(uuid, content);
  };

  return {
    beginTurn() {
      unread.clear();
      early = [];
      held = [];
      stopping = false;
    },
    /** Throws when the message cannot be steered: it stays pending and is queued at the end. */
    add(turn: TurnRef, messageId: string, content: Content) {
      const active = translator.activeTurn;
      if (stopping || active?.runId !== turn.runId || active.attempt !== turn.attempt) {
        throw new Error("The turn has ended.");
      }
      if (supported === false) {
        throw new Error("This Claude Code version does not confirm messages sent mid-turn.");
      }
      if (supported === null) early.push({ turn, messageId, content });
      else deliver(turn, messageId, content);
    },
    /** Takes the CLI's report about a steered message; false for any other message. */
    lifecycle(raw: unknown): boolean {
      const message = raw as Record<string, unknown>;
      if (message.type === "system" && message.subtype === "init") {
        supported = Array.isArray(message.capabilities) && message.capabilities.includes(LIFECYCLE);
        const waiting = early;
        early = [];
        if (supported) for (const m of waiting) deliver(m.turn, m.messageId, m.content);
        return false;
      }
      if (message.type !== "command_lifecycle") return false;
      const uuid = String(message.command_uuid);
      const steer = unread.get(uuid);
      if (!steer) return false;
      if (message.state === "queued") return true;
      unread.delete(uuid);
      if (message.state === "started") {
        if (held.length > 0) {
          held = [];
          translator.continueTurn(steer.turn);
        }
        emit([
          { type: "steer-updated", ...steer.turn, messageId: steer.messageId, state: "delivered" },
        ]);
      } else if (unread.size === 0) {
        release();
      }
      return true;
    },
    /** The events of a message, less the turn's end while an unread message will continue it. */
    hold(raw: unknown, events: AdapterEvent[]): AdapterEvent[] {
      if ((raw as { type?: unknown }).type !== "result" || stopping || unread.size === 0) {
        return events;
      }
      held = events.filter(isEnd);
      return events.filter((event) => !isEnd(event));
    },
    /** The user stopped the turn: nothing continues it. Returns the uuids still unread. */
    stop(): string[] {
      stopping = true;
      early = [];
      return [...unread.keys()];
    },
    /** The process ended: a turn whose end was held ends now. */
    exit() {
      unread.clear();
      release();
    },
  };
}
