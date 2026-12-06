import { createManualScheduler } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { createClient } from "./client.ts";
import type { TransportFactory } from "./transport.ts";

/** A transport the test drives by hand. */
function fakeTransport() {
  const opened: { sent: string[]; handlers: Parameters<TransportFactory>[0]; closed: boolean }[] =
    [];
  const factory: TransportFactory = (handlers) => {
    const conn = { sent: [] as string[], handlers, closed: false };
    opened.push(conn);
    return {
      send: (text) => conn.sent.push(text),
      close: () => {
        if (conn.closed) return;
        conn.closed = true;
        handlers.onClose();
      },
    };
  };
  return { factory, opened };
}

const welcome = (minPeerProtocolVersion: number) =>
  JSON.stringify({
    type: "welcome",
    handshake: { protocolVersion: 5, minPeerProtocolVersion, appVersion: "s", capabilityFlags: [] },
    server: { appVersion: "s", protocolVersion: 5, platform: "test", buildKind: "dev" },
  });

describe("version handshake", () => {
  it("shows version-mismatch when the server needs a newer client", () => {
    const { factory, opened } = fakeTransport();
    const client = createClient({
      transport: factory,
      appVersion: "t",
      scheduler: createManualScheduler(),
    });
    opened[0]?.handlers.onOpen();
    opened[0]?.handlers.onMessage(welcome(99));
    expect(client.connection.getState().status).toBe("version-mismatch");
  });

  it("goes live with a compatible server", () => {
    const { factory, opened } = fakeTransport();
    const client = createClient({
      transport: factory,
      appVersion: "t",
      scheduler: createManualScheduler(),
    });
    opened[0]?.handlers.onOpen();
    opened[0]?.handlers.onMessage(welcome(1));
    expect(client.connection.getState().status).toBe("live");
  });
});

describe("probe", () => {
  it("keeps a socket that answers, replaces one that does not", () => {
    const { factory, opened } = fakeTransport();
    const scheduler = createManualScheduler();
    const client = createClient({
      transport: factory,
      appVersion: "t",
      scheduler,
      probeTimeoutMs: 1000,
    });
    opened[0]?.handlers.onOpen();
    opened[0]?.handlers.onMessage(welcome(1));

    client.probe();
    const ping = JSON.parse(opened[0]?.sent.at(-1) ?? "{}");
    expect(ping.type).toBe("ping");
    opened[0]?.handlers.onMessage(JSON.stringify({ type: "pong", id: ping.id }));
    scheduler.advance(2000);
    expect(opened).toHaveLength(1);

    client.probe();
    scheduler.advance(1000);
    // No pong: the dead socket is closed and a new one is opened after the backoff.
    expect(opened[0]?.closed).toBe(true);
    scheduler.advance(1000);
    expect(opened.length).toBe(2);
  });
});
