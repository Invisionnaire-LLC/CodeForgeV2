import type { RunId, SessionId, ThreadId } from "@codeforge/contracts";
import { createManualScheduler } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import type { AdapterEvent } from "../adapter.ts";
import { chunkText, createReplayAdapter, replyFor } from "./replayAdapter.ts";

const runId = "run_0190b3a5-7c1e-7abc-8def-000000000001" as RunId;

describe("replay script", () => {
  it("chunks rejoin into the exact text, whitespace included", () => {
    const text = "one  two\nthree\n\n- four";
    expect(chunkText(text).join("")).toBe(text);
  });

  it("quotes the message and fails only for /fail", () => {
    expect(replyFor("hi\nthere")).toMatchObject({ fail: false });
    expect(replyFor("hi\nthere").reply).toContain("> hi\n> there");
    expect(replyFor("/fail now").fail).toBe(true);
  });
});

describe("replay session", () => {
  async function play(text: string) {
    const scheduler = createManualScheduler();
    const adapter = createReplayAdapter({ scheduler, startDelayMs: 10, chunkDelayMs: 1 });
    const session = await adapter.openSession({
      sessionId: "ses_0190b3a5-7c1e-7abc-8def-000000000002" as SessionId,
      threadId: "thr_0190b3a5-7c1e-7abc-8def-000000000003" as ThreadId,
      cwd: "/work",
      runtimeMode: "supervised",
    });
    const events: AdapterEvent[] = [];
    session.onEvent((e) => events.push(e));
    await session.startTurn({ runId, attempt: 1, text });
    return { scheduler, session, events };
  }

  it("starts the turn, streams the item and ends the turn", async () => {
    const { scheduler, events } = await play("hello");
    scheduler.runAll();
    expect(events[0]).toMatchObject({ type: "turn-updated", phase: "started" });
    expect(events.at(-1)).toMatchObject({ type: "turn-updated", phase: "ended" });
    const streamed = events.flatMap((e) => (e.type === "output-delta" ? [e.text] : [])).join("");
    expect(streamed).toBe(replyFor("hello").reply);
  });

  it("stops streaming on interrupt and reports the turn cancelled", async () => {
    const { scheduler, session, events } = await play("hello");
    scheduler.advance(15);
    await session.interrupt({ runId, attempt: 1 });
    scheduler.runAll();
    expect(events.at(-1)).toMatchObject({ phase: "failed", failure: { code: "cancelled" } });
    expect(events.filter((e) => e.type === "turn-updated" && e.phase === "ended")).toEqual([]);
  });
});
