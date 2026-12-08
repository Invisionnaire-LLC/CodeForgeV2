import type { InstanceId, UsageSummary } from "@codeforge/contracts";
import type { UsageRow } from "../db/store.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * Where a period starts and how it is cut up (decision 227): the past 24 hours by the hour, a
 * longer one as whole days of the user's own calendar, today included. `tzOffsetMinutes` is the
 * client's `Date.getTimezoneOffset()`.
 */
export function usageSince(
  now: number,
  days: number,
  tzOffsetMinutes: number,
): { since: number; bucketMs: number } {
  if (days === 1) return { since: Math.floor(now / HOUR) * HOUR - 23 * HOUR, bucketMs: HOUR };
  const offset = tzOffsetMinutes * 60_000;
  const today = Math.floor((now - offset) / DAY) * DAY + offset;
  return { since: today - (days - 1) * DAY, bucketMs: DAY };
}

const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : 0);

/**
 * Adds up what CodeForge's own runs used, per hour or day, account and model. The model is the
 * one the agent reported for the run, else the one chosen on the thread, else unknown. A run
 * whose agent gave no cost is counted as unpriced; a record that cannot be read is skipped.
 */
export function summarizeUsage(
  rows: readonly UsageRow[],
  options: { now: number; days: number; tzOffsetMinutes: number },
): UsageSummary {
  const { since, bucketMs } = usageSince(options.now, options.days, options.tzOffsetMinutes);
  const offset = bucketMs === DAY ? options.tzOffsetMinutes * 60_000 : 0;
  const buckets = new Map<string, UsageSummary["buckets"][number]>();
  for (const row of rows) {
    if (row.at < since) continue;
    let payload: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(row.payload);
      if (typeof parsed !== "object" || parsed === null) continue;
      payload = parsed as Record<string, unknown>;
    } catch {
      continue;
    }
    const debug = (
      typeof payload.debug === "object" && payload.debug !== null ? payload.debug : {}
    ) as Record<string, unknown>;
    const model =
      typeof debug.sessionModel === "string" && debug.sessionModel
        ? debug.sessionModel
        : row.threadModel;
    const at = Math.floor((row.at - offset) / bucketMs) * bucketMs + offset;
    const key = `${at}|${row.instanceId}|${model ?? ""}`;
    const bucket = buckets.get(key) ?? {
      at,
      instanceId: row.instanceId as InstanceId,
      model,
      runs: 0,
      inputTokens: 0,
      cachedTokens: 0,
      outputTokens: 0,
      costUsd: 0,
      unpricedRuns: 0,
    };
    bucket.runs += 1;
    bucket.inputTokens += count(payload.inputTokens);
    bucket.cachedTokens += count(debug.cacheReadTokens);
    bucket.outputTokens += count(payload.outputTokens);
    if (typeof payload.costUsd === "number") bucket.costUsd += payload.costUsd;
    else bucket.unpricedRuns += 1;
    buckets.set(key, bucket);
  }
  return {
    since,
    bucketMs,
    buckets: [...buckets.values()].sort(
      (a, b) =>
        a.at - b.at ||
        a.instanceId.localeCompare(b.instanceId) ||
        (a.model ?? "").localeCompare(b.model ?? ""),
    ),
  };
}
