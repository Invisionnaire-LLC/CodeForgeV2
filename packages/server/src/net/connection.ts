import {
  type AskId,
  ClientCommand,
  ClientMessage,
  type CommandResult,
  commandScopes,
  compareProtocol,
  type EventEnvelope,
  type Handshake,
  type ItemId,
  MIN_PEER_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
  type RunId,
  type Scope,
  type ServerInfo,
  type ServerMessage,
  type ServiceCall,
  type ServiceReply,
  type StreamTarget,
  serviceScopes,
  type TerminalId,
  type ThreadId,
  type WireError,
} from "@codeforge/contracts";
import { type DecidableCommand, type Engine, effectiveMode } from "@codeforge/core";
import type { Clock, Logger, Scheduler } from "@codeforge/shared";
import { type Auth, type DeviceContext, withinCeiling } from "../auth/auth.ts";
import type { Store } from "../db/store.ts";
import { checkProjectCreate, checkProjectRelocate, checkThreadPromote } from "../preflight.ts";
import { normalizeHome } from "../providers.ts";
import { ServiceError } from "../services/errors.ts";
import type { Services } from "../services/index.ts";

/** What a connection needs from the socket; the ws library and tests both provide it. */
export interface Socket {
  send(text: string): void;
  close(code?: number, reason?: string): void;
  readonly bufferedAmount: number;
}

export interface ConnectionDeps {
  engine: Engine;
  store: Store;
  serverInfo: ServerInfo;
  services: Services;
  /** Who this socket belongs to; re-read on every call so revocation and scope changes apply. */
  device: DeviceContext;
  auth: Pick<Auth, "refresh">;
  clock: Clock;
  scheduler: Scheduler;
  logger: Logger;
  platform: NodeJS.Platform;
  heartbeatMs?: number;
  /** Above this many buffered bytes, live deltas are dropped; persisted updates still arrive. */
  maxBufferedBytes?: number;
}

export interface Connection {
  receive(text: string): void;
  closed(): void;
  readonly deviceId: DeviceContext["deviceId"];
  /** The device was revoked: end the socket now (S51). */
  revoke(): void;
}

/** Commands that act on a thread's agent: limited by the device's mode ceiling (08). */
const CEILING_COMMANDS = new Set([
  "run.send",
  "run.steer",
  "run.steerQueued",
  "run.retry",
  "run.resumeQueue",
  "ask.respond",
]);

/** Past this many events a reconnecting client gets a fresh snapshot instead of a replay (S22). */
const REPLAY_LIMIT = 500;

const isShellEvent = (e: EventEnvelope) =>
  e.type.startsWith("project.") ||
  e.type.startsWith("projectAction.") ||
  e.type.startsWith("schedule.") ||
  e.type.startsWith("theme.") ||
  e.type.startsWith("board.") ||
  e.type.startsWith("module.") ||
  e.type.startsWith("thread.") ||
  e.type.startsWith("instance.");

export function createConnection(socket: Socket, deps: ConnectionDeps): Connection {
  const { engine, store, logger } = deps;
  const heartbeatMs = deps.heartbeatMs ?? 15_000;
  const maxBuffered = deps.maxBufferedBytes ?? 4 * 1024 * 1024;
  const subscriptions = new Map<string, () => void>();
  let greeted = false;
  let open = true;
  let cancelHeartbeat: (() => void) | null = null;

  const send = (message: ServerMessage) => {
    if (open) socket.send(JSON.stringify(message));
  };

  const heartbeat = () => {
    send({ type: "heartbeat", at: deps.clock.now() });
    cancelHeartbeat = deps.scheduler.setTimeout(heartbeat, heartbeatMs);
  };

  function hello(peer: Handshake) {
    const verdict = compareProtocol(
      { protocolVersion: PROTOCOL_VERSION, minPeerProtocolVersion: MIN_PEER_PROTOCOL_VERSION },
      peer,
    );
    if (verdict === "peer-too-old") {
      send({
        type: "fatal",
        error: { code: "version_unsupported", message: "This client is too old for the server." },
      });
      socket.close(4000, "version_unsupported");
      return;
    }
    greeted = true;
    send({
      type: "welcome",
      handshake: {
        protocolVersion: PROTOCOL_VERSION,
        minPeerProtocolVersion: MIN_PEER_PROTOCOL_VERSION,
        appVersion: deps.serverInfo.appVersion,
        capabilityFlags: [],
      },
      server: deps.serverInfo,
    });
    cancelHeartbeat = deps.scheduler.setTimeout(heartbeat, heartbeatMs);
  }

  /** The device as it is now; null (and the socket closed) once it was revoked. */
  function currentDevice(): DeviceContext | null {
    const device = deps.auth.refresh(deps.device.deviceId);
    if (!device) revoke();
    return device;
  }

  function revoke() {
    send({
      type: "fatal",
      error: { code: "device_revoked", message: "This device's access was revoked." },
    });
    socket.close(4003, "device_revoked");
  }

  /** The thread a command acts on, for the ceiling check. */
  function threadOf(cmd: ClientCommand) {
    const p = cmd.payload as { threadId?: ThreadId; runId?: RunId; askId?: AskId };
    if (p.threadId) return store.read.thread(p.threadId);
    if (p.runId) {
      const run = store.read.run(p.runId);
      return run ? store.read.thread(run.threadId) : null;
    }
    if (p.askId) {
      const ask = store.read.ask(p.askId);
      return ask ? store.read.thread(ask.threadId) : null;
    }
    return null;
  }

  /** Scopes and the mode ceiling, server side, on every call (08). The UI only hides. */
  function authorize(device: DeviceContext, cmd: ClientCommand): WireError | null {
    const scope = commandScopes[cmd.type];
    if (!device.scopes.includes(scope)) {
      return { code: "permission_denied", message: "This device can't do that." };
    }
    if (
      cmd.type === "thread.setRuntimeMode" &&
      !withinCeiling(cmd.payload.runtimeMode, device.modeCeiling)
    ) {
      return {
        code: "ceiling_exceeded",
        message: "This device can't raise a thread to that mode.",
      };
    }
    if (
      cmd.type === "project.setThreadDefaults" &&
      cmd.payload.threadDefaults.runtimeMode !== null &&
      !withinCeiling(cmd.payload.threadDefaults.runtimeMode, device.modeCeiling)
    ) {
      return {
        code: "ceiling_exceeded",
        message: "This device can't make that mode a project's default.",
      };
    }
    if (CEILING_COMMANDS.has(cmd.type)) {
      const thread = threadOf(cmd);
      const mode = thread
        ? effectiveMode(thread, store.read.instance(thread.instanceId))
        : "supervised";
      if (!withinCeiling(mode, device.modeCeiling)) {
        return {
          code: "ceiling_exceeded",
          message: "This device can't act on threads in this mode.",
        };
      }
    }
    return null;
  }

  async function command(envelope: { commandId: string; type: string; payload: unknown }) {
    const commandId = envelope.commandId as CommandResult["commandId"];
    const parsed = ClientCommand.safeParse({ type: envelope.type, payload: envelope.payload });
    if (!parsed.success) {
      send({
        type: "commandResult",
        result: {
          status: "rejected",
          commandId,
          error: { code: "validation_failed", message: "That request was not valid." },
        },
      });
      logger.warn("invalid command", { commandId, type: envelope.type });
      return;
    }
    const cmd = parsed.data;
    const device = currentDevice();
    if (!device) return;
    // A new thread starts no higher than this device may act on (decision 246); the client's
    // own value is never trusted.
    if (cmd.type === "thread.create") cmd.payload.modeCeiling = device.modeCeiling;
    // One spelling per folder, so the core sees two accounts on one folder (decision 263).
    if (cmd.type === "instance.add" && cmd.payload.homeDir !== undefined) {
      cmd.payload.homeDir = normalizeHome(cmd.payload.kind, cmd.payload.homeDir);
    }
    if (cmd.type === "instance.update" && cmd.payload.homeDir !== undefined) {
      const kind = store.read.instance(cmd.payload.instanceId)?.kind ?? "";
      cmd.payload.homeDir = normalizeHome(kind, cmd.payload.homeDir);
    }
    const denied = authorize(device, cmd);
    if (denied) {
      send({ type: "commandResult", result: { status: "rejected", commandId, error: denied } });
      return;
    }
    const refused = await deps.services.preflight(cmd);
    if (refused) {
      send({
        type: "commandResult",
        result: {
          status: "rejected",
          commandId,
          error: {
            code: refused.code,
            message: refused.message,
            ...(refused.details ? { details: refused.details } : {}),
          },
        },
      });
      return;
    }
    const decidable: DecidableCommand =
      cmd.type === "project.create"
        ? await checkProjectCreate(cmd.payload, deps.platform)
        : cmd.type === "project.relocate"
          ? await checkProjectRelocate(cmd.payload, deps.platform)
          : cmd.type === "thread.promote"
            ? await checkThreadPromote(cmd.payload, store.read, deps.platform)
            : cmd;
    send({ type: "commandResult", result: engine.submit(commandId, decidable, { receipt: true }) });
  }

  /** Service calls: plain request/response, no receipts (04). */
  async function call(request: ServiceCall): Promise<ServiceReply> {
    const { correlationId } = request;
    const device = currentDevice();
    if (!device) {
      return { correlationId, error: { code: "device_revoked", message: "Access revoked." } };
    }
    const scope = (serviceScopes as Record<string, Scope | undefined>)[request.method];
    if (scope && !device.scopes.includes(scope)) {
      return {
        correlationId,
        error: { code: "permission_denied", message: "This device can't do that." },
      };
    }
    try {
      return {
        correlationId,
        result: (await deps.services.call(request.method, request.params, device)) ?? null,
      };
    } catch (error) {
      if (error instanceof ServiceError) {
        return {
          correlationId,
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {}),
          },
        };
      }
      logger.error("service call failed", { method: request.method, error });
      return { correlationId, error: { code: "internal", message: "Something went wrong." } };
    }
  }

  function subscribeTerminal(subscriptionId: string, terminalId: TerminalId) {
    try {
      const sub = deps.services.terminals.subscribe(terminalId, {
        data: (data) =>
          send({ type: "terminal-output", subscriptionId, terminalId, data, reset: false }),
        exit: (exitCode) => send({ type: "terminal-exit", subscriptionId, terminalId, exitCode }),
      });
      send({
        type: "terminal-output",
        subscriptionId,
        terminalId,
        data: sub.scrollback,
        reset: true,
      });
      if (!sub.view.running) {
        send({ type: "terminal-exit", subscriptionId, terminalId, exitCode: sub.view.exitCode });
      }
      subscriptions.set(subscriptionId, sub.off);
    } catch {
      send({
        type: "subscriptionError",
        subscriptionId,
        error: { code: "not_found", message: "That terminal is gone." },
      });
    }
  }

  function subscribe(subscriptionId: string, target: StreamTarget, afterSequence?: number) {
    subscriptions.get(subscriptionId)?.();
    if (target.stream === "terminal") {
      subscribeTerminal(subscriptionId, target.terminalId);
      return;
    }
    const dropped = new Set<ItemId>();
    const forThread = target.stream === "thread" ? target.threadId : null;
    const relevant = (e: EventEnvelope) =>
      forThread === null ? isShellEvent(e) : e.threadId === forThread;

    const replay =
      afterSequence === undefined ? null : store.eventsAfter(afterSequence, REPLAY_LIMIT);
    if (replay && replay.length < REPLAY_LIMIT) {
      const events = replay.filter(relevant);
      if (events.length > 0) send({ type: "events", subscriptionId, events });
    } else if (forThread === null) {
      const snap = store.shellSnapshot();
      send({
        type: "snapshot",
        subscriptionId,
        sequence: snap.sequence,
        reset: afterSequence !== undefined,
        data: {
          server: deps.serverInfo,
          projects: snap.projects,
          threads: snap.threads,
          instances: snap.instances,
          actions: snap.actions,
          themes: snap.themes,
          board: snap.board,
          schedules: snap.schedules,
          modules: snap.modules,
        },
      });
    } else {
      const snap = store.threadSnapshot(forThread);
      if (!snap) {
        send({
          type: "subscriptionError",
          subscriptionId,
          error: { code: "not_found", message: "That thread no longer exists." },
        });
        return;
      }
      send({
        type: "snapshot",
        subscriptionId,
        sequence: snap.sequence,
        reset: afterSequence !== undefined,
        data: snap.data,
      });
    }

    // Registered in the same tick as the snapshot: commits are synchronous, so nothing is missed.
    const offEvents = engine.onEvents((all) => {
      const events = all.filter(relevant);
      if (events.length > 0) send({ type: "events", subscriptionId, events });
    });
    const offLive =
      forThread === null
        ? () => {}
        : engine.onLive((delta) => {
            if (delta.threadId !== forThread) return;
            // A slow viewer: drop live text rather than buffer without bound, then tell it to
            // fall back to the persisted text for that item (S24).
            if (socket.bufferedAmount > maxBuffered) {
              dropped.add(delta.itemId);
              return;
            }
            if (dropped.has(delta.itemId)) {
              dropped.delete(delta.itemId);
              send({ type: "resync-item", subscriptionId, itemId: delta.itemId });
            }
            send({
              type: "live",
              subscriptionId,
              itemId: delta.itemId,
              offset: delta.offset,
              text: delta.text,
            });
          });
    subscriptions.set(subscriptionId, () => {
      offEvents();
      offLive();
    });
  }

  return {
    receive(text) {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        logger.warn("unparseable message");
        return;
      }
      const parsed = ClientMessage.safeParse(raw);
      if (!parsed.success) {
        // A newer client may send types this server does not know: log and skip.
        logger.warn("unknown or invalid message", {
          type: (raw as { type?: unknown } | null)?.type,
        });
        return;
      }
      const message = parsed.data;
      if (message.type === "hello") {
        hello(message.handshake);
        return;
      }
      if (!greeted) {
        socket.close(4001, "hello required");
        return;
      }
      switch (message.type) {
        case "command":
          command(message.command).catch((error) => {
            logger.error("command failed", { error });
            send({
              type: "commandResult",
              result: {
                status: "rejected",
                commandId: message.command.commandId,
                error: { code: "internal", message: "Something went wrong." },
              },
            });
          });
          break;
        case "subscribe": {
          const device = currentDevice();
          if (!device) break;
          const needed: Scope = message.target.stream === "terminal" ? "terminal" : "read";
          if (!device.scopes.includes(needed)) {
            send({
              type: "subscriptionError",
              subscriptionId: message.subscriptionId,
              error: { code: "permission_denied", message: "This device can't open that." },
            });
            break;
          }
          subscribe(message.subscriptionId, message.target, message.afterSequence);
          break;
        }
        case "unsubscribe":
          subscriptions.get(message.subscriptionId)?.();
          subscriptions.delete(message.subscriptionId);
          break;
        case "ping":
          send({ type: "pong", id: message.id });
          break;
        case "call":
          void call(message.call).then((reply) => send({ type: "reply", reply }));
          break;
      }
    },
    deviceId: deps.device.deviceId,
    revoke,
    closed() {
      open = false;
      cancelHeartbeat?.();
      for (const off of subscriptions.values()) off();
      subscriptions.clear();
    },
  };
}
