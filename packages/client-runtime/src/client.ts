import {
  type AttachmentId,
  type ClientCommandType,
  type ClientMessage,
  type CommandEnvelope,
  type CommandId,
  type CommandInput,
  type CommandResult,
  compareProtocol,
  type EventEnvelope,
  HistoryPage,
  type ItemId,
  MIN_PEER_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  ServerMessage,
  ShellSnapshot,
  type StreamTarget,
  type TerminalId,
  type ThreadId,
  ThreadSnapshot,
  type WireError,
} from "@codeforge/contracts";
import {
  type Cancel,
  type Clock,
  createIdGenerator,
  type Scheduler,
  systemClock,
  systemScheduler,
} from "@codeforge/shared";
import { createStore, type StoreApi } from "zustand/vanilla";
import {
  applyLiveText,
  applyShellEvents,
  applyThreadEvents,
  emptyShell,
  emptyThread,
  mergeHistory,
  type ShellState,
  shellFromSnapshot,
  type ThreadState,
  threadFromSnapshot,
} from "./state.ts";
import type { Transport, TransportFactory } from "./transport.ts";

export type ConnectionStatus =
  | "connecting"
  | "live"
  | "offline"
  | "version-mismatch"
  /** No valid device token: this browser must pair (08). */
  | "unauthenticated"
  /** The server revoked this device; it stays cut off. */
  | "revoked";

export interface ConnectionState {
  status: ConnectionStatus;
  /** Consecutive failed attempts since the last live connection. */
  attempts: number;
}

/** A refused service call, with the server's code, message and details. */
export class ServiceCallError extends Error {
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;
  constructor(error: WireError | { code: string; message: string; details?: undefined }) {
    super(error.message);
    this.name = "ServiceCallError";
    this.code = error.code;
    this.details = error.details;
  }
}

export interface TerminalListener {
  /** `reset`: the server's scrollback, replacing whatever the view shows (after a reconnect). */
  output(data: string, reset: boolean): void;
  exit(exitCode: number | null): void;
}

export interface ThreadHandle {
  store: StoreApi<ThreadState>;
  release(): void;
}

export interface CodeForgeClient {
  connection: StoreApi<ConnectionState>;
  shell: StoreApi<ShellState>;
  openThread(threadId: ThreadId): ThreadHandle;
  /** Generic command call; retried with the same id after a reconnect, so it never applies twice. */
  command<T extends ClientCommandType>(type: T, payload: CommandInput<T>): Promise<CommandResult>;
  /** Sends a message and shows it in the thread at once, before the server confirms. */
  sendMessage(
    threadId: ThreadId,
    text: string,
    attachmentIds?: readonly AttachmentId[],
  ): Promise<CommandResult>;
  reconnectNow(): void;
  /**
   * Checks the existing socket (on window focus, network change) and replaces it only if it does
   * not answer. OS "offline" reports are unreliable, so this always tries.
   */
  probe(): void;
  /** A read-only service call. Rejects if the connection drops before the reply. */
  call(method: string, params: unknown): Promise<unknown>;
  /** Fetches the next older page of the thread's history and merges it. */
  loadOlder(threadId: ThreadId): Promise<void>;
  /** Streams a terminal's output; resubscribes (scrollback first) after every reconnect. */
  subscribeTerminal(terminalId: TerminalId, listener: TerminalListener): () => void;
  close(): void;
}

export interface ClientOptions {
  transport: TransportFactory;
  /**
   * A single-use connection ticket for the next socket (08), or null when this device has no
   * valid token. Rejects on network failure (the client retries with backoff). Absent: no auth.
   */
  getTicket?: () => Promise<string | null>;
  appVersion: string;
  clock?: Clock;
  scheduler?: Scheduler;
  /** Jitter source in [0, 1). */
  random?: () => number;
  /** Batching window for stream messages (one frame by default). */
  frameMs?: number;
  /**
   * Asks for one call when queued stream messages should be applied, and returns a cancel. A
   * browser passes its animation frame; without it a `frameMs` timer is used.
   */
  requestFrame?: (flush: () => void) => Cancel;
  /** How long a closed thread keeps its subscription in case it is reopened. */
  threadGraceMs?: number;
  /** How long a probe waits for `pong` before replacing the socket. */
  probeTimeoutMs?: number;
  /** Fetches an older history page over HTTP (08); the socket is used when absent. */
  fetchHistory?: (threadId: ThreadId, beforeOrdinal: number, limit: number) => Promise<unknown>;
}

interface ThreadEntry {
  store: StoreApi<ThreadState>;
  refs: number;
  cancelRelease: Cancel | null;
}

interface PendingCommand {
  envelope: CommandEnvelope;
  resolve(result: CommandResult): void;
}

const SHELL = "shell";
const threadSub = (threadId: ThreadId) => `thread:${threadId}`;

export function createClient(options: ClientOptions): CodeForgeClient {
  const clock = options.clock ?? systemClock;
  const scheduler = options.scheduler ?? systemScheduler;
  const random = options.random ?? Math.random;
  const frameMs = options.frameMs ?? 16;
  const requestFrame =
    options.requestFrame ?? ((flush: () => void) => scheduler.setTimeout(flush, frameMs));
  const graceMs = options.threadGraceMs ?? 30_000;
  const ids = createIdGenerator(clock);

  const connection = createStore<ConnectionState>(() => ({ status: "connecting", attempts: 0 }));
  const shell = createStore<ShellState>(() => emptyShell);
  const threads = new Map<ThreadId, ThreadEntry>();
  const pending = new Map<CommandId, PendingCommand>();
  const calls = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();
  let cancelProbe: Cancel | null = null;
  let callCounter = 0;
  const terminalSubs = new Map<string, { terminalId: TerminalId; listener: TerminalListener }>();

  let transport: Transport | null = null;
  let live = false;
  let closed = false;
  let cancelReconnect: Cancel | null = null;

  // Stream messages for a thread are applied once per frame, so React renders once per frame.
  const queued = new Map<ThreadId, ((s: ThreadState) => ThreadState)[]>();
  let cancelFrame: Cancel | null = null;
  const flushFrame = () => {
    cancelFrame = null;
    for (const [threadId, updates] of queued) {
      const entry = threads.get(threadId);
      if (!entry) continue;
      entry.store.setState((s) => updates.reduce((acc, f) => f(acc), s), true);
    }
    queued.clear();
  };
  const enqueue = (threadId: ThreadId, update: (s: ThreadState) => ThreadState) => {
    const list = queued.get(threadId) ?? [];
    list.push(update);
    queued.set(threadId, list);
    cancelFrame ??= requestFrame(flushFrame);
  };

  const send = (message: ClientMessage) => {
    if (transport) transport.send(JSON.stringify(message));
  };

  const subscribe = (subscriptionId: string, target: StreamTarget, afterSequence: number) => {
    send({
      type: "subscribe",
      subscriptionId,
      target,
      ...(afterSequence > 0 ? { afterSequence } : {}),
    });
  };

  function onWelcome(server: { protocolVersion: number; minPeerProtocolVersion: number }) {
    const verdict = compareProtocol(
      { protocolVersion: PROTOCOL_VERSION, minPeerProtocolVersion: MIN_PEER_PROTOCOL_VERSION },
      server,
    );
    // The server needs a newer client: show "please update" instead of failing in odd ways (08).
    if (verdict === "self-too-old") {
      connection.setState({ status: "version-mismatch", attempts: 0 });
      closed = true;
      transport?.close();
      return;
    }
    live = true;
    connection.setState({ status: "live", attempts: 0 });
    subscribe(SHELL, { stream: "shell" }, shell.getState().sequence);
    for (const [threadId, entry] of threads) {
      subscribe(
        threadSub(threadId),
        { stream: "thread", threadId },
        entry.store.getState().sequence,
      );
    }
    for (const [subscriptionId, sub] of terminalSubs) {
      subscribe(subscriptionId, { stream: "terminal", terminalId: sub.terminalId }, 0);
    }
    for (const command of pending.values()) send({ type: "command", command: command.envelope });
  }

  function threadIdOf(subscriptionId: string): ThreadId | null {
    return subscriptionId.startsWith("thread:") ? (subscriptionId.slice(7) as ThreadId) : null;
  }

  function onMessage(text: string) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return;
    }
    const parsed = ServerMessage.safeParse(raw);
    if (!parsed.success) return;
    const message = parsed.data;
    switch (message.type) {
      case "welcome":
        onWelcome(message.handshake);
        return;
      case "fatal":
        if (message.error.code === "device_revoked") {
          connection.setState({ status: "revoked", attempts: 0 });
          closed = true;
          return;
        }
        if (message.error.code === "version_unsupported") {
          connection.setState({ status: "version-mismatch", attempts: 0 });
          closed = true;
        }
        return;
      case "commandResult": {
        const entry = pending.get(message.result.commandId);
        if (!entry) return;
        pending.delete(message.result.commandId);
        entry.resolve(message.result);
        return;
      }
      case "heartbeat":
        return;
      case "pong":
        cancelProbe?.();
        cancelProbe = null;
        return;
      case "reply": {
        const entry = calls.get(message.reply.correlationId);
        if (!entry) return;
        calls.delete(message.reply.correlationId);
        if ("error" in message.reply) entry.reject(new ServiceCallError(message.reply.error));
        else entry.resolve(message.reply.result);
        return;
      }
      case "snapshot": {
        const threadId = threadIdOf(message.subscriptionId);
        if (threadId === null) {
          const snapshot = ShellSnapshot.safeParse(message.data);
          if (snapshot.success)
            shell.setState(shellFromSnapshot(snapshot.data, message.sequence), true);
          return;
        }
        const snapshot = ThreadSnapshot.safeParse(message.data);
        if (!snapshot.success) return;
        queued.delete(threadId);
        threads
          .get(threadId)
          ?.store.setState((s) => threadFromSnapshot(s, snapshot.data, message.sequence), true);
        return;
      }
      case "events": {
        const threadId = threadIdOf(message.subscriptionId);
        if (threadId === null) {
          shell.setState((s) => applyShellEvents(s, message.events), true);
        } else {
          const events: readonly EventEnvelope[] = message.events;
          enqueue(threadId, (s) => applyThreadEvents(s, events));
        }
        return;
      }
      case "live": {
        const threadId = threadIdOf(message.subscriptionId);
        if (threadId === null) return;
        const { itemId, offset, text: chunk } = message;
        enqueue(threadId, (s) => applyLiveText(s, itemId as ItemId, offset, chunk));
        return;
      }
      case "terminal-output":
        terminalSubs.get(message.subscriptionId)?.listener.output(message.data, message.reset);
        return;
      case "terminal-exit":
        terminalSubs.get(message.subscriptionId)?.listener.exit(message.exitCode);
        return;
      case "subscriptionError": {
        const terminal = terminalSubs.get(message.subscriptionId);
        if (terminal) {
          terminal.listener.exit(null);
          terminalSubs.delete(message.subscriptionId);
          return;
        }
        const threadId = threadIdOf(message.subscriptionId);
        if (threadId !== null && message.error.code === "not_found") {
          threads.get(threadId)?.store.setState({ status: "missing" });
        }
        return;
      }
      case "resync-item": {
        // Live text for this item had gaps: fall back to the persisted text until it catches up.
        const threadId = threadIdOf(message.subscriptionId);
        if (threadId === null) return;
        const itemId = message.itemId as ItemId;
        enqueue(threadId, (s) => {
          if (!(itemId in s.liveText)) return s;
          const { [itemId]: _dropped, ...liveText } = s.liveText;
          return { ...s, liveText };
        });
        return;
      }
    }
  }

  let connectAttempt = 0;
  function retryLater() {
    const attempts = connection.getState().attempts + 1;
    connection.setState({ status: "offline", attempts });
    const delay = Math.min(5000, 250 * 2 ** Math.min(attempts - 1, 5));
    cancelReconnect = scheduler.setTimeout(connect, delay + Math.floor(delay * 0.3 * random()));
  }

  function connect() {
    cancelReconnect = null;
    if (closed) return;
    connection.setState((s) => ({ ...s, status: "connecting" }));
    if (!options.getTicket) {
      open(null);
      return;
    }
    const attempt = ++connectAttempt;
    options.getTicket().then(
      (ticket) => {
        if (attempt !== connectAttempt || closed || transport) return;
        if (ticket === null) {
          connection.setState({ status: "unauthenticated", attempts: 0 });
          return;
        }
        open(ticket);
      },
      () => {
        if (attempt === connectAttempt && !closed) retryLater();
      },
    );
  }

  function open(ticket: string | null) {
    transport = options.transport(
      {
        onOpen: () =>
          send({
            type: "hello",
            handshake: {
              protocolVersion: PROTOCOL_VERSION,
              minPeerProtocolVersion: MIN_PEER_PROTOCOL_VERSION,
              appVersion: options.appVersion,
              capabilityFlags: [],
            },
          }),
        onMessage,
        onClose: () => {
          transport = null;
          live = false;
          cancelProbe?.();
          cancelProbe = null;
          for (const entry of calls.values()) {
            entry.reject(
              new ServiceCallError({ code: "offline", message: "The connection dropped." }),
            );
          }
          calls.clear();
          if (closed) return;
          retryLater();
        },
      },
      ticket,
    );
  }

  function command<T extends ClientCommandType>(
    type: T,
    payload: CommandInput<T>,
    commandId: CommandId = ids.next("command"),
  ): Promise<CommandResult> {
    const envelope: CommandEnvelope = { commandId, type, payload, issuedAt: clock.now() };
    return new Promise((resolve) => {
      pending.set(commandId, { envelope, resolve });
      if (live) send({ type: "command", command: envelope });
    });
  }

  function callService(method: string, params: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!live) {
        reject(new ServiceCallError({ code: "offline", message: "Not connected." }));
        return;
      }
      const correlationId = `c${++callCounter}`;
      calls.set(correlationId, { resolve, reject });
      send({ type: "call", call: { correlationId, method, params } });
    });
  }

  connect();

  return {
    connection,
    shell,
    command: (type, payload) => command(type, payload),
    async sendMessage(threadId, text, attachmentIds = []) {
      const commandId = ids.next("command");
      const entry = threads.get(threadId);
      entry?.store.setState((s) => ({
        pendingSends: [...s.pendingSends, { commandId, text, createdAt: clock.now(), error: null }],
      }));
      const result = await command(
        "run.send",
        { threadId, text, attachmentIds: [...attachmentIds] },
        commandId,
      );
      if (result.status === "rejected") {
        entry?.store.setState((s) => ({
          pendingSends: s.pendingSends.map((p) =>
            p.commandId === commandId ? { ...p, error: result.error } : p,
          ),
        }));
      }
      return result;
    },
    openThread(threadId) {
      let entry = threads.get(threadId);
      if (!entry) {
        entry = {
          store: createStore<ThreadState>(() => emptyThread),
          refs: 0,
          cancelRelease: null,
        };
        threads.set(threadId, entry);
        if (live) subscribe(threadSub(threadId), { stream: "thread", threadId }, 0);
      }
      entry.refs += 1;
      entry.cancelRelease?.();
      entry.cancelRelease = null;
      const held = entry;
      let released = false;
      return {
        store: held.store,
        release() {
          if (released) return;
          released = true;
          held.refs -= 1;
          if (held.refs > 0) return;
          held.cancelRelease = scheduler.setTimeout(() => {
            threads.delete(threadId);
            queued.delete(threadId);
            if (live) send({ type: "unsubscribe", subscriptionId: threadSub(threadId) });
          }, graceMs);
        },
      };
    },
    reconnectNow() {
      if (closed || transport) return;
      cancelReconnect?.();
      connect();
    },
    probe() {
      if (closed) return;
      if (!transport) {
        cancelReconnect?.();
        connect();
        return;
      }
      if (cancelProbe) return;
      const current = transport;
      send({ type: "ping", id: `p${++callCounter}` });
      cancelProbe = scheduler.setTimeout(() => {
        cancelProbe = null;
        // No answer: the socket is dead even if the OS has not noticed. Replace it.
        if (transport === current) current.close();
      }, options.probeTimeoutMs ?? 5000);
    },
    call: callService,
    async loadOlder(threadId) {
      const entry = threads.get(threadId);
      if (!entry) return;
      const state = entry.store.getState();
      if (!state.hasOlder || state.loadingOlder) return;
      const oldest = Math.min(...Object.values(state.runs).map((r) => r.ordinal));
      if (!Number.isFinite(oldest)) return;
      entry.store.setState({ loadingOlder: true });
      try {
        const page = HistoryPage.parse(
          options.fetchHistory
            ? await options.fetchHistory(threadId, oldest, 20)
            : await callService("history.page", { threadId, beforeOrdinal: oldest, limit: 20 }),
        );
        entry.store.setState((s) => mergeHistory(s, page), true);
      } catch {
        entry.store.setState({ loadingOlder: false });
      }
    },
    subscribeTerminal(terminalId, listener) {
      const subscriptionId = `terminal:${terminalId}:${++callCounter}`;
      terminalSubs.set(subscriptionId, { terminalId, listener });
      if (live) subscribe(subscriptionId, { stream: "terminal", terminalId }, 0);
      return () => {
        if (!terminalSubs.delete(subscriptionId)) return;
        if (live) send({ type: "unsubscribe", subscriptionId });
      };
    },
    close() {
      closed = true;
      cancelReconnect?.();
      cancelProbe?.();
      cancelFrame?.();
      transport?.close();
      transport = null;
    },
  };
}
