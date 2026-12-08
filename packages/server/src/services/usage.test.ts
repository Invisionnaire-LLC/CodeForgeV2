import { describe, expect, it } from "vitest";
import { summarizeUsage, usageSince } from "./usage.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 2026-12-08 15:30 UTC.
const now = Date.UTC(2026, 11, 8, 15, 30);
const row = (
  at: number,
  payload: object,
  instanceId = "ins_a",
  threadModel: string | null = null,
) => ({
  at,
  instanceId,
  threadModel,
  payload: JSON.stringify(payload),
});

describe("usage summary (decision 227)", () => {
  it("covers the past 24 hours by the hour, and longer periods from local midnight", () => {
    expect(usageSince(now, 1, 0)).toEqual({ since: Date.UTC(2026, 11, 7, 16), bucketMs: HOUR });
    expect(usageSince(now, 7, 0)).toEqual({ since: Date.UTC(2026, 11, 2), bucketMs: DAY });
    // Five hours behind UTC: the local day began at 05:00 UTC.
    expect(usageSince(now, 7, 300)).toEqual({ since: Date.UTC(2026, 11, 2, 5), bucketMs: DAY });
  });

  it("adds up runs of one day, account and model", () => {
    const summary = summarizeUsage(
      [
        row(Date.UTC(2026, 11, 8, 9), {
          inputTokens: 1000,
          outputTokens: 50,
          costUsd: 0.25,
          debug: { sessionModel: "opus", cacheReadTokens: 800 },
        }),
        row(Date.UTC(2026, 11, 8, 11), {
          inputTokens: 500,
          outputTokens: 20,
          costUsd: 0.5,
          debug: { sessionModel: "opus", cacheReadTokens: 100 },
        }),
        row(
          Date.UTC(2026, 11, 7, 23),
          { inputTokens: 10, outputTokens: 1, costUsd: 0.01 },
          "ins_b",
        ),
      ],
      { now, days: 7, tzOffsetMinutes: 0 },
    );
    expect(summary.since).toBe(Date.UTC(2026, 11, 2));
    expect(summary.buckets).toEqual([
      {
        at: Date.UTC(2026, 11, 7),
        instanceId: "ins_b",
        model: null,
        runs: 1,
        inputTokens: 10,
        cachedTokens: 0,
        outputTokens: 1,
        costUsd: 0.01,
        unpricedRuns: 0,
      },
      {
        at: Date.UTC(2026, 11, 8),
        instanceId: "ins_a",
        model: "opus",
        runs: 2,
        inputTokens: 1500,
        cachedTokens: 900,
        outputTokens: 70,
        costUsd: 0.75,
        unpricedRuns: 0,
      },
    ]);
  });

  it("falls back to the thread's model, counts runs without a cost, and skips what it cannot read", () => {
    const summary = summarizeUsage(
      [
        row(now - HOUR, { inputTokens: 5, outputTokens: 5 }, "ins_a", "gpt"),
        { at: now - HOUR, instanceId: "ins_a", threadModel: null, payload: "not json" },
      ],
      { now, days: 1, tzOffsetMinutes: 0 },
    );
    expect(summary.bucketMs).toBe(HOUR);
    expect(summary.buckets).toEqual([
      {
        at: Date.UTC(2026, 11, 8, 14),
        instanceId: "ins_a",
        model: "gpt",
        runs: 1,
        inputTokens: 5,
        cachedTokens: 0,
        outputTokens: 5,
        costUsd: 0,
        unpricedRuns: 1,
      },
    ]);
  });
});
