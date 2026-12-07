import { describe, expect, it } from "vitest";
import { debugRows, modelMismatch } from "./runDebug.ts";

const run = { id: "run_1", attempt: 1, createdAt: 1000, startedAt: 1500, endedAt: 3400 };
const value = (rows: ReturnType<typeof debugRows>, label: string) =>
  rows.find((row) => row.label === label)?.value ?? null;

describe("modelMismatch", () => {
  it("is true when another family answered than the one asked for", () => {
    expect(modelMismatch("opus", ["claude-sonnet-4-6"])).toBe(true);
    expect(modelMismatch("claude-opus-4-7", ["claude-haiku-4-5"])).toBe(true);
  });

  it("is false when the family answered, nothing was asked, or nothing was reported", () => {
    expect(modelMismatch("opus", ["claude-opus-4-7"])).toBe(false);
    expect(modelMismatch(null, ["claude-sonnet-4-6"])).toBe(false);
    expect(modelMismatch("opus", [])).toBe(false);
  });

  it("leaves names that are not a plain family alone", () => {
    expect(modelMismatch("opusplan", ["claude-sonnet-4-6"])).toBe(false);
    expect(modelMismatch("gpt-5", ["gpt-5-codex"])).toBe(false);
  });
});

describe("debugRows", () => {
  it("shows what the agent reported beside what the thread asked for", () => {
    const rows = debugRows({
      reported: {
        models: ["claude-opus-4-7"],
        apiKeySource: "none",
        fastMode: "on",
        serviceTier: "standard",
        firstTokenMs: 600,
        turns: 1,
        newInputTokens: 3,
        cacheReadTokens: 18_000,
        cacheWriteTokens: 100,
        sessionId: "sess-1",
        cliVersion: "2.1.0",
        account: { email: "dev@example.test", subscriptionType: "max" },
      },
      agentMs: 1700,
      account: { label: "Claude Code", kind: "claude", homeDir: null },
      asked: { model: "opus", effort: "high" },
      run,
    });
    expect(value(rows, "debug.model")).toBe("claude-opus-4-7 · asked for opus");
    expect(value(rows, "debug.account")).toBe(
      "Claude Code (claude) · dev@example.test · max plan · signed in, no API key",
    );
    expect(value(rows, "debug.speed")).toBe("fast mode on · service tier standard");
    expect(value(rows, "debug.timing")).toBe(
      "2.4s from sent to done · first output 0.5s after sending · 1.7s inside the agent · model's first token after 0.6s · 1 turn",
    );
    expect(value(rows, "debug.tokens")).toBe(
      "3 new in · 18.0k read from cache · 100 written to cache",
    );
    expect(value(rows, "debug.session")).toBe(
      "session sess-1 · CLI 2.1.0 · effort high · run run_1, attempt 1",
    );
    expect(rows.some((row) => row.warn)).toBe(false);
  });

  it("warns when a different model answered", () => {
    const rows = debugRows({
      reported: { models: ["claude-sonnet-4-6"], apiKeySource: "ANTHROPIC_API_KEY" },
      agentMs: null,
      account: null,
      asked: { model: "opus", effort: null },
      run,
    });
    expect(rows.find((row) => row.label === "debug.model")).toMatchObject({
      warn: true,
      value: "claude-sonnet-4-6 · asked for opus · not the model asked for",
    });
    expect(value(rows, "debug.account")).toBe("API key from ANTHROPIC_API_KEY");
  });

  it("says so when the agent reported nothing, and drops the rows with nothing to show", () => {
    const rows = debugRows({
      reported: null,
      agentMs: null,
      account: { label: "OpenCode", kind: "acp:opencode", homeDir: "/home/dev/.oc" },
      asked: { model: null, effort: null },
      run: { ...run, endedAt: null },
    });
    expect(value(rows, "debug.model")).toBe(
      "not reported by the agent · asked for the account's default",
    );
    expect(value(rows, "debug.account")).toBe("OpenCode (acp:opencode) · config in /home/dev/.oc");
    expect(rows.map((row) => row.label)).toEqual([
      "debug.model",
      "debug.account",
      "debug.timing",
      "debug.session",
    ]);
  });
});
