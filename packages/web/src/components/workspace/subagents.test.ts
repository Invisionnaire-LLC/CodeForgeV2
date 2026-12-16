import type { ItemStatus, ItemView, ModelCatalog } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { isOver, modelName, subagents, subagentTotals } from "./subagents.ts";

let sequence = 0;
function item(
  kind: string,
  status: ItemStatus,
  payload: Record<string, unknown>,
  parentItemId: string | null = null,
): ItemView {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    threadId: "thread-1",
    runId: "run-1",
    sequence,
    kind,
    status,
    startedAt: sequence * 1000,
    endedAt: status === "running" ? null : sequence * 1000 + 500,
    payload,
    parentItemId,
  } as unknown as ItemView;
}

describe("the thread's subagents (decision 333)", () => {
  it("lists those at work first, as they started, then the latest to end", () => {
    const list = subagents([
      item("subagent", "done", { label: "old" }),
      item("subagent", "running", { label: "first" }),
      item("command", "running", { command: "ls" }),
      item("subagent", "failed", { label: "new", error: "No room" }),
      item("subagent", "running", { label: "second" }),
    ]);
    expect(list.map((a) => a.label)).toEqual(["first", "second", "new", "old"]);
    expect(list[2]).toMatchObject({ state: "failed", error: "No room" });
  });

  it("says what one is doing from its newest step under way", () => {
    const agent = item("subagent", "running", { label: "a" });
    const doing = (...work: ItemView[]) => subagents([agent, ...work])[0]?.now;
    expect(doing()).toMatchObject({ doing: "starting" });
    const read = item("tool-call", "running", { name: "Read", summary: "src/a.ts" }, agent.id);
    expect(doing(read)).toMatchObject({ doing: "reading", on: "src/a.ts" });
    const run = item("command", "running", { command: "pnpm test" }, agent.id);
    expect(doing(read, run)).toMatchObject({ doing: "running", on: "pnpm test" });
    expect(doing({ ...read, status: "done" })).toMatchObject({ doing: "thinking", on: "" });
    const edit = item("file-change", "running", { changes: [{ path: "b.ts" }] }, agent.id);
    expect(doing(edit)).toMatchObject({ doing: "editing", on: "b.ts" });
    const inner = item("subagent", "running", { label: "Inner" }, agent.id);
    expect(doing(inner)).toMatchObject({ doing: "waiting", on: "Inner" });
    const tool = item("tool-call", "running", { name: "mcp__x__y", summary: "{}" }, agent.id);
    expect(doing(tool)).toMatchObject({ doing: "using", on: "mcp__x__y" });
  });

  it("tells one left running from one that was stopped", () => {
    const states = subagents([
      item("subagent", "stopped", { leftRunning: true }),
      item("subagent", "stopped", {}),
      item("subagent", "stopped", { leftRunning: false, endUnseen: true }),
    ]).map((a) => a.state);
    expect(states).toEqual(["ended", "stopped", "left"]);
  });

  it("leaves out those cleared, and offers to clear only those that ended", () => {
    const list = subagents([
      item("subagent", "done", { label: "gone", cleared: true }),
      item("subagent", "failed", { label: "failed" }),
      item("subagent", "stopped", { label: "left", leftRunning: true }),
      item("subagent", "running", { label: "busy" }),
    ]);
    expect(list.map((a) => [a.label, isOver(a)])).toEqual([
      ["busy", false],
      ["left", false],
      ["failed", true],
    ]);
  });

  it("adds up tokens and has none for one that reported none", () => {
    const list = subagents([
      item("subagent", "done", { inputTokens: 100, cachedTokens: 80, outputTokens: 5 }),
      item("subagent", "done", { inputTokens: 10, cachedTokens: 0, outputTokens: 1 }),
      item("subagent", "done", {}),
    ]);
    expect(list[0]?.tokens).toBeNull();
    expect(subagentTotals(list)).toEqual({ input: 110, cached: 80, output: 6 });
  });

  it("knows how full its context is only with both figures", () => {
    const list = subagents([
      item("subagent", "done", { contextUsed: 50_000, contextWindow: 200_000 }),
      item("subagent", "done", { contextUsed: 50_000 }),
    ]);
    expect(list.map((a) => a.contextPct)).toEqual([null, 25]);
  });

  it("keeps its tool steps and leaves out its words", () => {
    const agent = item("subagent", "done", {});
    const [row] = subagents([
      agent,
      item("assistant-text", "done", { text: "Looking." }, agent.id),
      item("command", "failed", { command: "ls x" }, agent.id),
    ]);
    expect(row?.steps).toMatchObject([{ doing: "running", on: "ls x", failed: true }]);
  });

  it("names a model as the account does, or readably", () => {
    const catalog = { models: [{ id: "gpt-6", label: "GPT-6" }] } as unknown as ModelCatalog;
    expect(modelName("gpt-6", catalog)).toBe("GPT-6");
    expect(modelName("claude-haiku-4-5-20251001", null)).toBe("Haiku 4.5");
    expect(modelName("claude-sonnet-5", null)).toBe("Sonnet 5");
    expect(modelName("other-model", catalog)).toBe("other-model");
  });
});
