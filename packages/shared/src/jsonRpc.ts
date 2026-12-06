import type { Logger } from "./logger.ts";
import { type Cancel, type Scheduler, systemScheduler } from "./scheduler.ts";

/** A spawned agent process, as the server lends it (an adapter never reaches the OS). */
export interface RpcChild {
  readonly pid: number | null;
  write(text: string): boolean;
  end(): void;
  /** Already-decoded text (a stateful UTF-8 decoder runs in the host, 05 rule 19). */
  onStdout(listener: (text: string) => void): void;
  onStderr(listener: (text: string) => void): void;
  /** Fires once: the process exited or could not start. */
  onExit(listener: (reason: string) => void): void;
}

export type RpcId = string | number;

export class RpcError extends Error {
  readonly code: number;
  readonly data: unknown;
  constructor(code: number, message: string, data?: unknown) {
    super(message);
    this.name = "RpcError";
    this.code = code;
    this.data = data;
  }
}

/** The process is gone; every pending request fails with this at once (05, JSON-RPC rules). */
export class RpcClosed extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "RpcClosed";
  }
}

export interface Rpc {
  request<T = unknown>(method: string, params: unknown, timeoutMs?: number): Promise<T>;
  notify(method: string, params?: unknown): void;
  onNotification(listener: (method: string, params: Record<string, unknown>) => void): void;
  /** Server-to-client requests (approvals). Answer each with `respond` or `respondError`. */
  onRequest(listener: (id: RpcId, method: string, params: Record<string, unknown>) => void): void;
  respond(id: RpcId, result: unknown): void;
  respondError(id: RpcId, code: number, message: string): void;
  /** The last lines the process wrote to stderr, for failure messages. */
  stderrTail(): string;
  readonly closed: Promise<string>;
}

export interface RpcOptions {
  /** Names the peer in logs. */
  name: string;
  /**
   * Send the `"jsonrpc": "2.0"` member, as the specification requires (ACP). Codex's app-server
   * dialect leaves it out.
   */
  versionField: boolean;
  defaultTimeoutMs?: number;
  /** Request timeouts; the system's timers by default. */
  scheduler?: Scheduler;
}

/**
 * JSON-RPC 2.0 over newline-delimited JSON (05, JSON-RPC client rules). Every request has a
 * timeout; a closed process rejects all pending requests at once; unknown or malformed messages are
 * logged and skipped, never fatal.
 */
export function createRpc(child: RpcChild, logger: Logger, options: RpcOptions): Rpc {
  const defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  const version = options.versionField ? { jsonrpc: "2.0" } : {};
  const scheduler = options.scheduler ?? systemScheduler;
  let nextId = 1;
  let buffer = "";
  let closedReason: string | null = null;
  const stderr: string[] = [];
  const pending = new Map<
    RpcId,
    { resolve(v: unknown): void; reject(e: Error): void; cancel: Cancel }
  >();
  const notificationListeners: ((m: string, p: Record<string, unknown>) => void)[] = [];
  const requestListeners: ((id: RpcId, m: string, p: Record<string, unknown>) => void)[] = [];
  let resolveClosed: (reason: string) => void = () => {};
  const closed = new Promise<string>((resolve) => {
    resolveClosed = resolve;
  });

  const close = (reason: string) => {
    if (closedReason !== null) return;
    closedReason = reason;
    for (const [id, entry] of pending) {
      entry.cancel();
      entry.reject(new RpcClosed(reason));
      pending.delete(id);
    }
    resolveClosed(reason);
  };

  const send = (message: Record<string, unknown>) => {
    if (closedReason !== null) return false;
    try {
      return child.write(`${JSON.stringify({ ...version, ...message })}\n`);
    } catch (error) {
      close(`write failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };

  const handle = (line: string) => {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      logger.warn(`${options.name}: unparseable line`, { length: line.length });
      return;
    }
    const id = message.id as RpcId | undefined;
    const method = typeof message.method === "string" ? message.method : null;
    const params = (message.params ?? {}) as Record<string, unknown>;
    if (method !== null && id !== undefined) {
      for (const listener of requestListeners) listener(id, method, params);
      if (requestListeners.length === 0) {
        send({ id, error: { code: -32601, message: "No handler" } });
      }
      return;
    }
    if (method !== null) {
      for (const listener of notificationListeners) listener(method, params);
      return;
    }
    if (id !== undefined) {
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      entry.cancel();
      const error = message.error as
        | { code?: number; message?: string; data?: unknown }
        | undefined;
      if (error) {
        entry.reject(new RpcError(error.code ?? -32000, error.message ?? "error", error.data));
      } else {
        entry.resolve(message.result);
      }
    }
  };

  child.onStdout((text) => {
    buffer += text;
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) handle(line);
      newline = buffer.indexOf("\n");
    }
  });
  child.onStderr((text) => {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      stderr.push(line.slice(0, 500));
      if (stderr.length > 20) stderr.shift();
    }
  });
  child.onExit((reason) => close(reason));

  return {
    request<T>(method: string, params: unknown, timeoutMs = defaultTimeoutMs): Promise<T> {
      if (closedReason !== null) return Promise.reject(new RpcClosed(closedReason));
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        const cancel = scheduler.setTimeout(() => {
          pending.delete(id);
          reject(new RpcError(-32000, `${method} timed out after ${timeoutMs} ms`));
        }, timeoutMs);
        pending.set(id, { resolve: resolve as (v: unknown) => void, reject, cancel });
        if (!send({ id, method, params })) {
          // `send` closed the client, which rejected this request already.
        }
      });
    },
    notify(method, params) {
      send(params === undefined ? { method } : { method, params });
    },
    onNotification(listener) {
      notificationListeners.push(listener);
    },
    onRequest(listener) {
      requestListeners.push(listener);
    },
    respond(id, result) {
      send({ id, result });
    },
    respondError(id, code, message) {
      send({ id, error: { code, message } });
    },
    stderrTail: () => stderr.slice(-5).join("\n"),
    closed,
  };
}
