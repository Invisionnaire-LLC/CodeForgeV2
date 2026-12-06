import type { ItemId, ServerMessage, ThreadId } from "@codeforge/contracts";
import { noopLogger } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { ALL_SCOPES, type DeviceContext, LOCAL_DEVICE_ID } from "../auth/auth.ts";
import { createHarness } from "../testing/harness.ts";
import { createConnection } from "./connection.ts";

const localDevice: DeviceContext = {
  deviceId: LOCAL_DEVICE_ID,
  label: "This computer",
  kind: "local",
  scopes: ALL_SCOPES,
  modeCeiling: "full-access",
};

describe("S24 — slow viewer", () => {
  it("drops live text while the socket is backed up, then marks the item for resync", async () => {
    const h = await createHarness();
    const threadId: ThreadId = await h.thread(await h.project());
    const sent: ServerMessage[] = [];
    let buffered = 0;
    const connection = createConnection(
      {
        send: (text) => sent.push(JSON.parse(text) as ServerMessage),
        close: () => {},
        get bufferedAmount() {
          return buffered;
        },
      },
      {
        engine: h.engine,
        store: h.store,
        serverInfo: { appVersion: "t", protocolVersion: 1, platform: "test", buildKind: "dev" },
        services: h.services(),
        device: localDevice,
        auth: { refresh: () => localDevice },
        clock: h.scheduler.clock,
        scheduler: h.scheduler,
        logger: noopLogger,
        platform: "linux",
        maxBufferedBytes: 1000,
      },
    );
    const hello = {
      protocolVersion: 1,
      minPeerProtocolVersion: 1,
      appVersion: "t",
      capabilityFlags: [],
    };
    connection.receive(JSON.stringify({ type: "hello", handshake: hello }));
    connection.receive(
      JSON.stringify({
        type: "subscribe",
        subscriptionId: "t",
        target: { stream: "thread", threadId },
      }),
    );
    const itemId = "itm_0190b3a5-7c1e-7abc-8def-000000000001" as ItemId;
    const live = (offset: number, text: string) =>
      h.engine.publishLive({ threadId, itemId, offset, text });

    live(0, "one ");
    buffered = 5000;
    live(4, "two ");
    live(8, "three ");
    buffered = 0;
    live(14, "four");

    const types = sent
      .filter((m) => m.type === "live" || m.type === "resync-item")
      .map((m) => m.type);
    expect(types).toEqual(["live", "resync-item", "live"]);
    connection.closed();
  });
});

describe("service calls", () => {
  it("answers ping and pages history", async () => {
    const h = await createHarness();
    const threadId: ThreadId = await h.thread(await h.project());
    for (let i = 0; i < 3; i += 1) {
      h.send(threadId, `m${i}`);
      await h.settle();
    }
    const sent: ServerMessage[] = [];
    const connection = createConnection(
      {
        send: (text) => sent.push(JSON.parse(text) as ServerMessage),
        close: () => {},
        bufferedAmount: 0,
      },
      {
        engine: h.engine,
        store: h.store,
        serverInfo: { appVersion: "t", protocolVersion: 1, platform: "test", buildKind: "dev" },
        services: h.services(),
        device: localDevice,
        auth: { refresh: () => localDevice },
        clock: h.scheduler.clock,
        scheduler: h.scheduler,
        logger: noopLogger,
        platform: "linux",
      },
    );
    const hello = {
      protocolVersion: 1,
      minPeerProtocolVersion: 1,
      appVersion: "t",
      capabilityFlags: [],
    };
    connection.receive(JSON.stringify({ type: "hello", handshake: hello }));
    connection.receive(JSON.stringify({ type: "ping", id: "p1" }));
    connection.receive(
      JSON.stringify({
        type: "call",
        call: {
          correlationId: "c1",
          method: "history.page",
          params: { threadId, beforeOrdinal: 3, limit: 1 },
        },
      }),
    );
    expect(sent.find((m) => m.type === "pong")).toEqual({ type: "pong", id: "p1" });
    // Service calls answer asynchronously.
    await new Promise((resolve) => setImmediate(resolve));
    const reply = sent.find((m) => m.type === "reply");
    expect(reply).toMatchObject({ reply: { correlationId: "c1", result: { hasMore: true } } });
    const result = (reply as { reply: { result: { runs: { ordinal: number }[] } } }).reply.result;
    expect(result.runs.map((r) => r.ordinal)).toEqual([2]);
    connection.closed();
  });
});
