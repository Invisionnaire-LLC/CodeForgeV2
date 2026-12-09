import type { UsageLimit, UsageSummary } from "@codeforge/contracts";

type Bucket = UsageSummary["buckets"][number];
export type UsageMetric = "cost" | "tokens";

/** What the models processed: everything read and everything written. */
const tokensOf = (bucket: Bucket) =>
  bucket.inputTokens + bucket.cacheReadTokens + bucket.cacheWriteTokens + bucket.outputTokens;
const measure = (bucket: Bucket, metric: UsageMetric) =>
  metric === "cost" ? bucket.costUsd : tokensOf(bucket);

/** A count to three figures: 950, 888K, 39.8M, 3.18B. */
export function shortCount(n: number): string {
  if (n < 1000) return String(Math.round(n));
  const [unit, letter] = n < 999_500 ? [1e3, "K"] : n < 999_500_000 ? [1e6, "M"] : [1e9, "B"];
  const value = n / unit;
  return `${value.toFixed(value >= 99.95 ? 0 : value >= 9.995 ? 1 : 2)}${letter}`;
}

/** The period added up (decisions 227, 229). */
export function usageTotals(buckets: readonly Bucket[]) {
  const totals = {
    tokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    costUsd: 0,
    inputCostUsd: 0,
    cacheReadCostUsd: 0,
    cacheWriteCostUsd: 0,
    outputCostUsd: 0,
    savingsUsd: 0,
    unpricedTokens: 0,
  };
  for (const bucket of buckets) {
    totals.tokens += tokensOf(bucket);
    for (const key of Object.keys(totals) as (keyof typeof totals)[])
      if (key !== "tokens") totals[key] += bucket[key];
  }
  return totals;
}

const TYPES = ["input", "cacheRead", "cacheWrite", "output"] as const;
export type UsageType = (typeof TYPES)[number] | "other";

/**
 * The period by kind of token, kinds with nothing left out. A cost that came as a total only is
 * its own part, so the parts add up to the whole.
 */
export function usageTypes(
  totals: ReturnType<typeof usageTotals>,
  metric: UsageMetric,
): { type: UsageType; value: number }[] {
  const parts: { type: UsageType; value: number }[] = TYPES.map((type) => ({
    type,
    value: totals[metric === "cost" ? (`${type}CostUsd` as const) : (`${type}Tokens` as const)],
  }));
  if (metric === "cost") {
    const divided = parts.reduce((sum, part) => sum + part.value, 0);
    parts.push({ type: "other", value: totals.costUsd - divided });
  }
  return parts.filter((part) => part.value >= (metric === "cost" ? 0.005 : 1));
}

/** The providers of the period, the largest share of the metric first. */
export function usageProviders(
  summary: UsageSummary,
  metric: UsageMetric,
): { provider: string; sessions: number; costUsd: number; tokens: number; share: number }[] {
  const rows = new Map(
    summary.providers.map((p) => [p.provider, { sessions: p.sessions, costUsd: 0, tokens: 0 }]),
  );
  for (const bucket of summary.buckets) {
    let row = rows.get(bucket.provider);
    if (!row) {
      row = { sessions: 0, costUsd: 0, tokens: 0 };
      rows.set(bucket.provider, row);
    }
    row.costUsd += bucket.costUsd;
    row.tokens += tokensOf(bucket);
  }
  const of = (row: { costUsd: number; tokens: number }) =>
    metric === "cost" ? row.costUsd : row.tokens;
  const total = [...rows.values()].reduce((sum, row) => sum + of(row), 0);
  return [...rows]
    .map(([provider, row]) => ({ provider, ...row, share: total > 0 ? of(row) / total : 0 }))
    .sort((a, b) => of(b) - of(a) || b.tokens - a.tokens || a.provider.localeCompare(b.provider));
}

/**
 * The period by account (decision 267), the largest share of the metric first. An account that
 * is not known (a removed one, or requests from before accounts were recorded) is "".
 */
export function usageAccounts(
  summary: UsageSummary,
  metric: UsageMetric,
): {
  account: string;
  provider: string;
  sessions: number;
  costUsd: number;
  tokens: number;
  share: number;
}[] {
  const sessions = new Map<string, number>();
  for (const a of summary.accounts)
    sessions.set(a.account, (sessions.get(a.account) ?? 0) + a.sessions);
  const rows = new Map<string, { provider: string; costUsd: number; tokens: number }>();
  for (const bucket of summary.buckets) {
    let row = rows.get(bucket.account);
    if (!row) {
      row = { provider: bucket.provider, costUsd: 0, tokens: 0 };
      rows.set(bucket.account, row);
    }
    row.costUsd += bucket.costUsd;
    row.tokens += tokensOf(bucket);
  }
  const of = (row: { costUsd: number; tokens: number }) =>
    metric === "cost" ? row.costUsd : row.tokens;
  const total = [...rows.values()].reduce((sum, row) => sum + of(row), 0);
  return [...rows]
    .map(([account, row]) => ({
      account,
      provider: row.provider,
      sessions: sessions.get(account) ?? 0,
      costUsd: row.costUsd,
      tokens: row.tokens,
      share: total > 0 ? of(row) / total : 0,
    }))
    .sort((a, b) => of(b) - of(a) || b.tokens - a.tokens || a.account.localeCompare(b.account));
}

/**
 * The period as one account used it (decision 268): its requests only, and its sessions under
 * its provider, so every figure of the window reads as that account's. `null` is every account.
 */
export function usageForAccount(summary: UsageSummary, account: string | null): UsageSummary {
  if (account === null) return summary;
  const accounts = summary.accounts.filter((a) => a.account === account);
  return {
    ...summary,
    buckets: summary.buckets.filter((b) => b.account === account),
    providers: accounts.map((a) => ({ provider: a.provider, sessions: a.sessions })),
    accounts,
  };
}

/**
 * Each provider's colour in the chart. Claude Code keeps its orange and Codex the text's own
 * ink; other agents take the next of four hues by name, so a colour stays with its agent
 * whatever the period shows first. The hues were checked against each other for colour-blind
 * readers on the light and dark cards (decision 229).
 */
export function usageColors(providers: readonly string[]): Record<string, string> {
  const hues = ["#338ced", "#00a888", "#9887ef", "#e24d8b"];
  const colors: Record<string, string> = {};
  let next = 0;
  for (const provider of [...providers].sort()) {
    if (provider === "claude") colors[provider] = "#d97757";
    else if (provider === "codex") colors[provider] = "var(--text)";
    else if (provider === "") colors[provider] = "var(--text-muted)";
    else {
      colors[provider] = hues[Math.min(next, hues.length - 1)] as string;
      next += 1;
    }
  }
  return colors;
}

/**
 * One row per hour or day from the period's start up to now, empty ones included, with a value
 * for each of `providers` in their order: the chart.
 */
export function usageSeries(
  summary: UsageSummary,
  now: number,
  metric: UsageMetric,
  providers: readonly string[],
): { at: number; values: number[] }[] {
  const rows = new Map<number, number[]>();
  for (let at = summary.since; at <= now; at += summary.bucketMs)
    rows.set(
      at,
      providers.map(() => 0),
    );
  for (const bucket of summary.buckets) {
    const values = rows.get(bucket.at);
    const index = providers.indexOf(bucket.provider);
    if (values && index !== -1) values[index] = (values[index] ?? 0) + measure(bucket, metric);
  }
  return [...rows].map(([at, values]) => ({ at, values }));
}

/** The period by model, the largest share of the metric first. */
export function usageModels(
  buckets: readonly Bucket[],
  metric: UsageMetric,
): {
  provider: string;
  model: string | null;
  costUsd: number;
  tokens: number;
  share: number;
  /** False when none of the model's requests could be priced. */
  priced: boolean;
}[] {
  const rows = new Map<
    string,
    { provider: string; model: string | null; costUsd: number; tokens: number; unpriced: number }
  >();
  for (const bucket of buckets) {
    const key = `${bucket.provider}|${bucket.model ?? ""}`;
    let row = rows.get(key);
    if (!row) {
      row = { provider: bucket.provider, model: bucket.model, costUsd: 0, tokens: 0, unpriced: 0 };
      rows.set(key, row);
    }
    row.costUsd += bucket.costUsd;
    row.tokens += tokensOf(bucket);
    row.unpriced += bucket.unpricedTokens;
  }
  const of = (row: { costUsd: number; tokens: number }) =>
    metric === "cost" ? row.costUsd : row.tokens;
  const total = [...rows.values()].reduce((sum, row) => sum + of(row), 0);
  return [...rows.values()]
    .map(({ unpriced, ...row }) => ({
      ...row,
      share: total > 0 ? of(row) / total : 0,
      priced: unpriced < row.tokens || row.tokens === 0,
    }))
    .sort((a, b) => of(b) - of(a) || b.tokens - a.tokens);
}

/** The hours or days with activity, the newest first: each provider's cost, and the row's totals. */
export function usageTimes(
  summary: UsageSummary,
  providers: readonly string[],
): { at: number; costs: number[]; costUsd: number; tokens: number }[] {
  const rows = new Map<number, { at: number; costs: number[]; costUsd: number; tokens: number }>();
  for (const bucket of summary.buckets) {
    let row = rows.get(bucket.at);
    if (!row) {
      row = { at: bucket.at, costs: providers.map(() => 0), costUsd: 0, tokens: 0 };
      rows.set(bucket.at, row);
    }
    const index = providers.indexOf(bucket.provider);
    if (index !== -1) row.costs[index] = (row.costs[index] ?? 0) + bucket.costUsd;
    row.costUsd += bucket.costUsd;
    row.tokens += tokensOf(bucket);
  }
  return [...rows.values()].sort((a, b) => b.at - a.at);
}

/** Round values for the chart's value axis, from zero to at least `max`. */
export function axisTicks(max: number): number[] {
  if (!(max > 0)) return [0];
  const rough = max / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
  const ticks: number[] = [];
  for (let i = 0; i * step < max + step - step * 1e-9; i += 1) ticks.push(i * step);
  return ticks;
}

type Point = readonly [number, number];

/**
 * The control points of a smooth curve through `points` that never rises above or dips below
 * the values it joins (monotone cubic), one pair per step between neighbours.
 */
function controls(points: readonly Point[]): [Point, Point][] {
  const n = points.length;
  const slope = (a: Point, b: Point) => (b[1] - a[1]) / (b[0] - a[0] || 1);
  const tangent = points.map((point, i) => {
    const before = points[i - 1];
    const after = points[i + 1];
    if (!before || !after) return 0;
    const s0 = slope(before, point);
    const s1 = slope(point, after);
    return s0 * s1 <= 0
      ? 0
      : Math.sign(s0) * Math.min(Math.abs(s0), Math.abs(s1), Math.abs(s0 + s1) / 4) * 2;
  });
  const segments: [Point, Point][] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i] as Point;
    const b = points[i + 1] as Point;
    const dx = (b[0] - a[0]) / 3;
    const ta = i === 0 ? (3 * slope(a, b) - (tangent[1] ?? 0)) / 2 : (tangent[i] ?? 0);
    const tb = i === n - 2 ? (3 * slope(a, b) - (tangent[i] ?? 0)) / 2 : (tangent[i + 1] ?? 0);
    segments.push([
      [a[0] + dx, a[1] + dx * ta],
      [b[0] - dx, b[1] - dx * tb],
    ]);
  }
  return segments;
}

const at = (point: Point) => `${+point[0].toFixed(1)},${+point[1].toFixed(1)}`;

/**
 * The chart's shapes for rows of values, one per series: each series as a line from the left
 * edge to the right, and the area under it down to the floor. Paths are in a `width` × `height`
 * box whose full height stands for `top`.
 */
export function chartAreas(
  rows: readonly (readonly number[])[],
  top: number,
  width: number,
  height: number,
): { line: string; area: string }[] {
  if (rows.length < 2 || !(top > 0)) return [];
  return (rows[0] ?? []).map((_, series) => {
    const points: Point[] = rows.map((values, i) => [
      (i / (rows.length - 1)) * width,
      height - ((values[series] ?? 0) / top) * height,
    ]);
    const curve = controls(points)
      .map(([c1, c2], i) => `C${at(c1)} ${at(c2)} ${at(points[i + 1] as Point)}`)
      .join("");
    const line = `M${at(points[0] as Point)}${curve}`;
    return { line, area: `${line}L${width},${height}L0,${height}Z` };
  });
}

/**
 * How far through its time a usage window is (0 to 1), and whether spending runs ahead of that
 * time, with it or under it; five points either way count as with it. Null when the provider
 * gives no length or reset time.
 */
export function limitPace(
  limit: Pick<UsageLimit, "windowMinutes" | "usedPercent" | "exceeded" | "resetAt">,
  now: number,
): { elapsed: number; pace: "ahead" | "on" | "under" } | null {
  if (limit.windowMinutes === null || limit.resetAt === null) return null;
  const length = limit.windowMinutes * 60_000;
  const elapsed = Math.max(0, Math.min(1, (length - (limit.resetAt - now)) / length));
  const gap = (limit.exceeded ? 100 : (limit.usedPercent ?? 0)) - elapsed * 100;
  return { elapsed, pace: gap > 5 ? "ahead" : gap < -5 ? "under" : "on" };
}
