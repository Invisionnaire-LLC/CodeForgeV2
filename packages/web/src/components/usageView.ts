import type { UsageSummary } from "@codeforge/contracts";

type Bucket = UsageSummary["buckets"][number];
export type UsageMetric = "cost" | "tokens";

/** What the model processed: everything read and everything written. */
const tokensOf = (bucket: Bucket) => bucket.inputTokens + bucket.outputTokens;
const measure = (bucket: Bucket, metric: UsageMetric) =>
  metric === "cost" ? bucket.costUsd : tokensOf(bucket);

/** The period added up (decision 227). */
export function usageTotals(buckets: readonly Bucket[]) {
  const totals = {
    runs: 0,
    tokens: 0,
    inputTokens: 0,
    cachedTokens: 0,
    costUsd: 0,
    unpricedRuns: 0,
  };
  for (const bucket of buckets) {
    totals.runs += bucket.runs;
    totals.tokens += tokensOf(bucket);
    totals.inputTokens += bucket.inputTokens;
    totals.cachedTokens += bucket.cachedTokens;
    totals.costUsd += bucket.costUsd;
    totals.unpricedRuns += bucket.unpricedRuns;
  }
  return totals;
}

/** One value per hour or day from the period's start up to now, empty ones included: the chart. */
export function usageSeries(
  summary: UsageSummary,
  now: number,
  metric: UsageMetric,
): { at: number; value: number }[] {
  const values = new Map<number, number>();
  for (const bucket of summary.buckets)
    values.set(bucket.at, (values.get(bucket.at) ?? 0) + measure(bucket, metric));
  const series: { at: number; value: number }[] = [];
  for (let at = summary.since; at <= now; at += summary.bucketMs)
    series.push({ at, value: values.get(at) ?? 0 });
  return series;
}

/** The period split by model or by account, the largest share of the metric first. */
export function usageBreakdown(
  buckets: readonly Bucket[],
  by: "model" | "instanceId",
  metric: UsageMetric,
): { key: string | null; costUsd: number; tokens: number; runs: number; share: number }[] {
  const rows = new Map<string | null, { costUsd: number; tokens: number; runs: number }>();
  for (const bucket of buckets) {
    const row = rows.get(bucket[by]) ?? { costUsd: 0, tokens: 0, runs: 0 };
    row.costUsd += bucket.costUsd;
    row.tokens += tokensOf(bucket);
    row.runs += bucket.runs;
    rows.set(bucket[by], row);
  }
  const of = (row: { costUsd: number; tokens: number }) =>
    metric === "cost" ? row.costUsd : row.tokens;
  const total = [...rows.values()].reduce((sum, row) => sum + of(row), 0);
  return [...rows.entries()]
    .map(([key, row]) => ({ key, ...row, share: total > 0 ? of(row) / total : 0 }))
    .sort((a, b) => b.share - a.share || b.tokens - a.tokens);
}
