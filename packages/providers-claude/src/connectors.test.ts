import { noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectorSettings,
  connectorsFrom,
  localStatusFrom,
  watchConnectors,
} from "./connectors.ts";

describe("connectorsFrom", () => {
  it("keeps only claude.ai connectors, by name and status", () => {
    expect(
      connectorsFrom([
        { name: "claude.ai Slack", status: "needs-auth", scope: "claudeai" },
        { name: "codeforge", status: "connected", scope: "dynamic" },
        { name: "claude.ai Gmail", status: "connected", source: "claudeai" },
        { name: "claude.ai Gmail", status: "connected", source: "claudeai" },
        { name: "x".repeat(201), status: "connected", scope: "claudeai" },
        { name: "claude.ai Odd", status: "who-knows", scope: "claudeai" },
      ]),
    ).toEqual([
      { name: "claude.ai Gmail", status: "connected" },
      // An unknown status reads as failed.
      { name: "claude.ai Odd", status: "failed" },
      { name: "claude.ai Slack", status: "needs-auth" },
    ]);
  });

  it("caps a report at 100 connectors", () => {
    const many = Array.from({ length: 150 }, (_, i) => ({
      name: `claude.ai ${String(i).padStart(3, "0")}`,
      status: "connected",
      scope: "claudeai",
    }));
    expect(connectorsFrom(many)).toHaveLength(100);
  });
});

describe("connectorSettings", () => {
  it("turns the off-list into start settings", () => {
    expect(connectorSettings({ all: false, names: [] })).toEqual({});
    expect(connectorSettings({ all: false, names: ["claude.ai Gmail"] })).toEqual({
      deniedMcpServers: [{ serverName: "claude.ai Gmail" }],
    });
    expect(connectorSettings({ all: true, names: ["claude.ai Gmail"] })).toEqual({
      disableClaudeAiConnectors: true,
    });
  });
});

describe("watchConnectors", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const slack = { name: "claude.ai Slack", status: "connected", scope: "claudeai" };

  it("reads at 3, 10 and 30 seconds, reports changes only, and skips an early empty list", async () => {
    let list: (typeof slack)[] = [];
    const reported: unknown[] = [];
    const watch = watchConnectors({
      read: async () => list,
      report: (l) => reported.push(l),
      allOff: () => false,
      logger: noopLogger,
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(reported).toEqual([]); // empty before any turn: not reported
    list = [slack];
    await vi.advanceTimersByTimeAsync(7000);
    expect(reported).toEqual([[{ name: "claude.ai Slack", status: "connected" }]]);
    await vi.advanceTimersByTimeAsync(20000);
    expect(reported).toHaveLength(1); // unchanged at 30 s
    list = [];
    watch.afterTurn();
    await vi.advanceTimersByTimeAsync(0);
    expect(reported.at(-1)).toEqual([]); // empty after a turn is real
    watch.stop();
  });

  it("reports nothing while all connectors are off, and survives a failing read", async () => {
    const reported: unknown[] = [];
    let allOff = true;
    let fail = false;
    const watch = watchConnectors({
      read: async () => {
        if (fail) throw new Error("no status");
        return [slack];
      },
      report: (l) => reported.push(l),
      allOff: () => allOff,
      logger: noopLogger,
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(reported).toEqual([]);
    allOff = false;
    fail = true;
    watch.afterTurn();
    await vi.advanceTimersByTimeAsync(0);
    expect(reported).toEqual([]);
    watch.stop();
  });

  it("does nothing without a status call, and nothing after it stops", async () => {
    const reported: unknown[] = [];
    const none = watchConnectors({
      read: undefined,
      report: (l) => reported.push(l),
      allOff: () => false,
      logger: noopLogger,
    });
    none.afterTurn();
    const stopped = watchConnectors({
      read: async () => [slack],
      report: (l) => reported.push(l),
      allOff: () => false,
      logger: noopLogger,
    });
    stopped.stop();
    await vi.advanceTimersByTimeAsync(30000);
    expect(reported).toEqual([]);
  });

  it("reports the local servers' state, even while all connectors are off", async () => {
    const reported: unknown[] = [];
    const local: unknown[] = [];
    const watch = watchConnectors({
      read: async () => [
        slack,
        { name: "unityMCP", status: "connected", scope: "dynamic" },
        { name: "codeforge", status: "connected", scope: "dynamic" },
      ],
      report: (l) => reported.push(l),
      allOff: () => true,
      localNames: () => new Set(["unityMCP"]),
      reportLocal: (l) => local.push(l),
      logger: noopLogger,
    });
    await vi.advanceTimersByTimeAsync(30000);
    expect(reported).toEqual([]);
    // Reported once: the same list later is not sent again.
    expect(local).toEqual([[{ name: "unityMCP", status: "connected" }]]);
    watch.stop();
  });
});

describe("localStatusFrom", () => {
  it("keeps only the given servers, sorted, an unknown state as failed", () => {
    expect(
      localStatusFrom(
        [
          { name: "unityMCP", status: "disabled", scope: "dynamic" },
          { name: "godot", status: "who-knows", scope: "dynamic" },
          { name: "codeforge", status: "connected", scope: "dynamic" },
          { name: "claude.ai Gmail", status: "connected", scope: "claudeai" },
        ],
        new Set(["unityMCP", "godot", "claude.ai Gmail"]),
      ),
    ).toEqual([
      { name: "godot", status: "failed" },
      { name: "unityMCP", status: "disabled" },
    ]);
  });
});
