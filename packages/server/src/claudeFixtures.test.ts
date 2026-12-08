import { readFileSync } from "node:fs";
import path from "node:path";
import type { RunId, ThreadId } from "@codeforge/contracts";
import { createFixtureAdapter, parseFixture } from "@codeforge/providers-claude";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

const fixture = (name: string) =>
  parseFixture(
    readFileSync(path.join(import.meta.dirname, "../../providers-claude/fixtures", name), "utf8"),
  );

type Harness = Awaited<ReturnType<typeof createHarness>>;

function items(h: Harness, runId: RunId) {
  return h.sqlite
    .prepare("SELECT kind, status, payload FROM items WHERE run_id = ? ORDER BY sequence")
    .all(runId)
    .map((r) => ({
      kind: String(r.kind),
      status: String(r.status),
      payload: JSON.parse(String(r.payload)) as Record<string, unknown>,
    }));
}

/**
 * Recorded from a real Claude Code session (CLI 2.1.337, SDK 0.3.337) against a scratch repo:
 * turn 1 asks to create hello.txt and the user approves the Write; turn 2 streams a long reply
 * and the user presses Stop partway.
 */
describe("fixture: approve-write-then-interrupt (real Claude Code)", () => {
  async function setup() {
    const h = await createHarness({
      adapter: createFixtureAdapter(fixture("approve-write-then-interrupt.jsonl")),
    });
    const threadId: ThreadId = await h.thread(await h.project("/workspace"));
    return { h, threadId };
  }

  it("raises the Write approval with the file and content, then completes once approved", async () => {
    const { h, threadId } = await setup();
    h.send(threadId, "Create a file named hello.txt containing exactly one line");
    await h.settle();

    const run = h.store.read.lastRun(threadId);
    expect(run?.status).toBe("waiting");
    expect(h.store.read.thread(threadId)?.status).toBe("needs-input");
    const [ask] = h.store.read.openAsks(run?.id as RunId);
    expect(ask).toMatchObject({
      kind: "approval",
      detail: { toolName: "Write", path: "hello.txt" },
    });
    expect(ask?.detail.preview).toContain("+Hello from CodeForge");
    expect(ask?.options.map((o) => o.id)).toContain("allow");

    h.client({
      type: "ask.respond",
      payload: { askId: ask?.id as never, answer: { optionId: "allow" } },
    });
    await h.settle();

    expect(h.store.read.run(run?.id as RunId)?.status).toBe("completed");
    const kinds = items(h, run?.id as RunId);
    const fileChange = kinds.find((i) => i.kind === "file-change");
    expect(fileChange?.status).toBe("done");
    expect(JSON.stringify(fileChange?.payload)).toContain("hello.txt");
    const text = kinds.filter((i) => i.kind === "assistant-text");
    expect(text.at(-1)).toMatchObject({ status: "done" });
    expect(String(text.at(-1)?.payload.text)).toContain("hello.txt");
    expect(kinds.find((i) => i.kind === "usage")?.payload.outputTokens).toBeGreaterThan(0);
    // No reasoning item without reasoning text.
    for (const r of kinds.filter((i) => i.kind === "reasoning-summary")) {
      expect(String(r.payload.text).length).toBeGreaterThan(0);
    }
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
  });

  it("a Stop mid-stream ends the run interrupted and the partial reply stopped, never done", async () => {
    const { h, threadId } = await setup();
    h.send(threadId, "first");
    await h.settle();
    const [ask] = h.store.read.openAsks(h.store.read.lastRun(threadId)?.id as RunId);
    h.client({
      type: "ask.respond",
      payload: { askId: ask?.id as never, answer: { optionId: "allow" } },
    });
    await h.settle();

    h.send(threadId, "Write the numbers from 1 to 300 in words");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    expect(run?.status).toBe("running");
    h.client({
      type: "run.interrupt",
      payload: { threadId, runId: run?.id as RunId, force: false },
    });
    await h.settle();

    const settled = h.store.read.run(run?.id as RunId);
    expect(settled?.status).toBe("interrupted");
    expect(settled?.failure).toBeNull();
    const text = items(h, run?.id as RunId).filter((i) => i.kind === "assistant-text");
    expect(text.length).toBeGreaterThan(0);
    expect(text.every((i) => i.status === "stopped")).toBe(true);
    expect(String(text[0]?.payload.text)).toMatch(/^One/);
    expect(h.store.read.openItems(run?.id as RunId)).toEqual([]);
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
  });
});

describe("fixture: how a real Claude Code turn starts", () => {
  it("is running once the CLI sends its request, and connecting until the model answers", async () => {
    const h = await createHarness({
      adapter: createFixtureAdapter(fixture("approve-write-then-interrupt.jsonl")),
    });
    const threadId: ThreadId = await h.thread(await h.project("/workspace"));
    h.send(threadId, "Create a file named hello.txt containing exactly one line");
    await h.settle();

    const steps = h.events
      .filter((e) => e.type.startsWith("run.") || e.type === "item.opened")
      .map((e) =>
        e.type === "run.startupChanged"
          ? `startup:${String((e.payload as { startup: string | null }).startup)}`
          : e.type,
      );
    expect(steps.slice(0, 6)).toEqual([
      "run.queued",
      "run.attemptStarted",
      "run.started",
      "startup:connecting",
      "startup:null",
      "item.opened",
    ]);
    // The second request of the turn, after the approval, is the model at work.
    expect(steps.filter((s) => s.startsWith("startup:"))).toHaveLength(2);
    expect(h.store.read.lastRun(threadId)?.startup).toBeNull();
  });
});
