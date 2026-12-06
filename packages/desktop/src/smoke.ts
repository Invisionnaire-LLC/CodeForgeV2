import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import path from "node:path";
import type { ServerReady } from "./supervisor.ts";

/** A UUIDv7, as the protocol's ids require. */
function uuidV7(): string {
  const bytes = randomBytes(16);
  const ms = BigInt(Date.now());
  for (let i = 0; i < 6; i += 1) bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 0xffn);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const REPLAY_INSTANCE_ID = "ins_00000000-0000-7000-8000-000000000001";

/**
 * The installed-app smoke test (11): through the same protocol a browser uses, create a project
 * with the replay provider, run a thread to completion, and return. The caller then quits and
 * checks that nothing was left running.
 */
export async function runSmoke(ready: ServerReady, scratch: string): Promise<void> {
  const ticketResponse = await fetch(`${ready.url}/api/ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${ready.token}` },
  });
  if (!ticketResponse.ok) throw new Error(`ticket refused: ${ticketResponse.status}`);
  const { ticket } = (await ticketResponse.json()) as { ticket: string };
  const socket = new WebSocket(`${ready.url.replace("http", "ws")}/ws?ticket=${ticket}`);
  const messages: Record<string, unknown>[] = [];
  const waiters: {
    test(m: Record<string, unknown>): boolean;
    resolve(m: Record<string, unknown>): void;
  }[] = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data)) as Record<string, unknown>;
    messages.push(message);
    for (const w of [...waiters]) {
      if (w.test(message)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(message);
      }
    }
  };
  const next = (test: (m: Record<string, unknown>) => boolean, what: string, ms = 30_000) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const found = messages.find(test);
      if (found) {
        resolve(found);
        return;
      }
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms);
      waiters.push({
        test,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  await new Promise<void>((resolve, reject) => {
    socket.onopen = () => resolve();
    socket.onerror = () => reject(new Error("socket failed"));
  });
  const send = (m: unknown) => socket.send(JSON.stringify(m));
  send({
    type: "hello",
    handshake: {
      protocolVersion: 1,
      minPeerProtocolVersion: 1,
      appVersion: "smoke",
      capabilityFlags: [],
    },
  });
  await next((m) => m.type === "welcome", "welcome");

  const command = async (type: string, payload: unknown) => {
    const commandId = `cmd_${uuidV7()}`;
    send({ type: "command", command: { commandId, type, payload, issuedAt: Date.now() } });
    const reply = await next(
      (m) =>
        m.type === "commandResult" && (m.result as { commandId?: string }).commandId === commandId,
      type,
    );
    const result = reply.result as {
      status: string;
      createdIds?: string[];
      error?: { code: string };
    };
    if (result.status !== "accepted") throw new Error(`${type} rejected: ${result.error?.code}`);
    return result.createdIds ?? [];
  };

  const projectDir = path.join(scratch, "smoke-project");
  mkdirSync(projectDir, { recursive: true });
  const [projectId] = await command("project.create", { rootPath: projectDir });
  const [threadId] = await command("thread.create", { projectId, instanceId: REPLAY_INSTANCE_ID });
  send({
    type: "subscribe",
    subscriptionId: "smoke-thread",
    target: { stream: "thread", threadId },
  });
  await next(
    (m) => m.type === "snapshot" && m.subscriptionId === "smoke-thread",
    "thread snapshot",
  );
  await command("run.send", { threadId, text: "Smoke test: reply briefly.", attachmentIds: [] });
  await next(
    (m) =>
      m.type === "events" &&
      (m.events as { type: string }[]).some((e) => e.type === "run.completed"),
    "run completed",
    60_000,
  );

  // The native PTY module loads in the installed app: open a terminal, then close it.
  const call = async (method: string, params: unknown) => {
    const correlationId = `smoke-${uuidV7()}`;
    send({ type: "call", call: { correlationId, method, params } });
    const reply = await next(
      (m) =>
        m.type === "reply" &&
        (m.reply as { correlationId?: string }).correlationId === correlationId,
      method,
    );
    const r = reply.reply as { result?: unknown; error?: { code: string; message: string } };
    if (r.error) throw new Error(`${method} failed: ${r.error.code} ${r.error.message}`);
    return r.result;
  };
  const terminal = (await call("terminal.open", { threadId, cols: 80, rows: 24 })) as {
    id: string;
  };
  await call("terminal.kill", { terminalId: terminal.id });
  socket.close();
}
