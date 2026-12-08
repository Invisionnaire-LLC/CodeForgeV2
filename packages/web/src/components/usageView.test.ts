import type { UsageSummary } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { usageBreakdown, usageSeries, usageTotals } from "./usageView.ts";

const DAY = 86_400_000;
type Bucket = UsageSummary["buckets"][number];
const bucket = (over: Partial<Omit<Bucket, "instanceId">> & { instanceId?: string }) =>
  ({
    at: 0,
    instanceId: "ins_a",
    model: "opus",
    runs: 1,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    unpricedRuns: 0,
    ...over,
  }) as Bucket;

const buckets = [
  bucket({ at: 0, inputTokens: 900, cachedTokens: 600, outputTokens: 100, costUsd: 3 }),
  bucket({ at: 0, instanceId: "ins_b", model: "gpt", inputTokens: 90, outputTokens: 10, runs: 2 }),
  bucket({ at: 2 * DAY, inputTokens: 400, outputTokens: 100, costUsd: 1, unpricedRuns: 1 }),
];

describe("usage window figures (decision 227)", () => {
  it("totals the period", () => {
    expect(usageTotals(buckets)).toEqual({
      runs: 4,
      tokens: 1600,
      inputTokens: 1390,
      cachedTokens: 600,
      costUsd: 4,
      unpricedRuns: 1,
    });
  });

  it("gives the chart one value per day up to now, empty days included", () => {
    const summary = { since: 0, bucketMs: DAY, buckets };
    expect(usageSeries(summary, 2.5 * DAY, "cost")).toEqual([
      { at: 0, value: 3 },
      { at: DAY, value: 0 },
      { at: 2 * DAY, value: 1 },
    ]);
    expect(usageSeries(summary, 2.5 * DAY, "tokens").map((p) => p.value)).toEqual([1100, 0, 500]);
  });

  it("splits the period by model or account, largest share first", () => {
    expect(usageBreakdown(buckets, "model", "cost")).toEqual([
      { key: "opus", costUsd: 4, tokens: 1500, runs: 2, share: 1 },
      { key: "gpt", costUsd: 0, tokens: 100, runs: 2, share: 0 },
    ]);
    expect(usageBreakdown(buckets, "instanceId", "tokens").map((r) => [r.key, r.share])).toEqual([
      ["ins_a", 1500 / 1600],
      ["ins_b", 100 / 1600],
    ]);
    expect(usageBreakdown([bucket({})], "model", "cost")[0]?.share).toBe(0);
  });
});
