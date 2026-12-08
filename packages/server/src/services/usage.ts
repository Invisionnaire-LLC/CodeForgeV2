import type { UsageSummary } from "@codeforge/contracts";
import type { UsageRow } from "../db/store.ts";
import type { HistoryKind, HistorySource, UsageHistory } from "../usage/history.ts";
import type { PriceSource } from "../usage/prices.ts";
import { priceUsage, type RateTable } from "../usage/pricing.ts";
import type { UsageRecord } from "../usage/records.ts";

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

const count = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/**
 * CodeForge's own record of its runs, as requests, for the accounts whose CLI keeps no history
 * this server can read (decision 229). `providerOf` gives an account's kind, or null when its
 * history already has these runs. The model is the one the agent reported for the run, else the
 * one chosen on the thread, else unknown; a record that cannot be read is skipped.
 */
export function ownRecords(
  rows: readonly UsageRow[],
  providerOf: (instanceId: string) => string | null,
): UsageRecord[] {
  const records: UsageRecord[] = [];
  for (const row of rows) {
    const provider = providerOf(row.instanceId);
    if (provider === null) continue;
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
    const cacheRead = count(debug.cacheReadTokens);
    const cacheWrite = count(debug.cacheWriteTokens);
    records.push({
      provider,
      at: row.at,
      model:
        typeof debug.sessionModel === "string" && debug.sessionModel
          ? debug.sessionModel
          : (row.threadModel ?? ""),
      session: row.threadId,
      // A run's input figure has its cached input in it.
      input: Math.max(0, count(payload.inputTokens) - cacheRead - cacheWrite),
      cacheRead,
      cacheWrite,
      cacheWrite1h: 0,
      output: count(payload.outputTokens),
      speed: "standard",
      reportedCostUsd: typeof payload.costUsd === "number" ? payload.costUsd : null,
      key: null,
    });
  }
  return records;
}

type Bucket = UsageSummary["buckets"][number];

/**
 * Adds requests up per hour or day, provider and model, priced at `table`'s rates (or at the cost
 * the agent reported). A request that cannot be priced counts its tokens as unpriced. A session
 * is counted once per provider, however many buckets it spans.
 */
export function summarizeUsage(
  records: readonly UsageRecord[],
  table: RateTable,
  options: { now: number; days: number; tzOffsetMinutes: number },
): UsageSummary {
  const { since, bucketMs } = usageSince(options.now, options.days, options.tzOffsetMinutes);
  const offset = bucketMs === DAY ? options.tzOffsetMinutes * 60_000 : 0;
  const buckets = new Map<string, Bucket>();
  const sessions = new Map<string, Set<string>>();
  for (const record of records) {
    if (record.at < since) continue;
    const at = Math.floor((record.at - offset) / bucketMs) * bucketMs + offset;
    const key = `${at}|${record.provider}|${record.model}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        at,
        provider: record.provider,
        model: record.model || null,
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
      buckets.set(key, bucket);
    }
    bucket.inputTokens += record.input;
    bucket.cacheReadTokens += record.cacheRead;
    bucket.cacheWriteTokens += record.cacheWrite;
    bucket.outputTokens += record.output;
    const priced = priceUsage(table, record);
    if (priced) {
      bucket.costUsd += priced.costUsd;
      bucket.savingsUsd += priced.savingsUsd;
      if (priced.parts) {
        bucket.inputCostUsd += priced.parts.input;
        bucket.cacheReadCostUsd += priced.parts.cacheRead;
        bucket.cacheWriteCostUsd += priced.parts.cacheWrite;
        bucket.outputCostUsd += priced.parts.output;
      }
    } else {
      bucket.unpricedTokens += record.input + record.cacheRead + record.cacheWrite + record.output;
    }
    let seen = sessions.get(record.provider);
    if (!seen) {
      seen = new Set();
      sessions.set(record.provider, seen);
    }
    seen.add(record.session);
  }
  return {
    since,
    bucketMs,
    buckets: [...buckets.values()].sort(
      (a, b) =>
        a.at - b.at ||
        a.provider.localeCompare(b.provider) ||
        (a.model ?? "").localeCompare(b.model ?? ""),
    ),
    providers: [...sessions]
      .map(([provider, seen]) => ({ provider, sessions: seen.size }))
      .sort((a, b) => a.provider.localeCompare(b.provider)),
  };
}

/** What the Usage window reads besides the database (decision 229). */
export interface UsageSources {
  history: UsageHistory;
  prices: PriceSource;
  /** The config home an account's CLI uses: its own, or the CLI's default. */
  home(kind: HistoryKind, homeDir: string | null): string;
}

/**
 * Whose history holds an account's requests. The ACP wrappers of Claude Code and Codex run the
 * same agents, which write to the CLI's default home whatever the account is called.
 */
const HISTORY_OF: Record<string, HistoryKind> = {
  claude: "claude",
  codex: "codex",
  "acp:claude-acp": "claude",
  "acp:codex-acp": "codex",
};

/**
 * The Usage window's figures. A Claude Code or Codex account is read from its CLI's own history,
 * which holds CodeForge's runs and everything else done with that CLI; two accounts on one home
 * are read once. Any other account, and one whose history folder is not there, is read from
 * CodeForge's own record of its runs, so nothing is counted twice.
 */
export async function readUsage(
  store: {
    instances(): readonly { id: string; kind: string; homeDir: string | null }[];
    usageRows(since: number): UsageRow[];
  },
  sources: UsageSources | undefined,
  options: { now: number; days: number; tzOffsetMinutes: number },
): Promise<UsageSummary> {
  const instances = store.instances();
  const kinds = new Map<string, string>(instances.map((i) => [i.id, i.kind]));
  const homes = new Map<string, HistorySource>();
  const inHistory = new Set<string>();
  if (sources) {
    for (const instance of instances) {
      const kind = HISTORY_OF[instance.kind];
      if (!kind) continue;
      const own = instance.kind === kind ? instance.homeDir : null;
      const source: HistorySource = { kind, home: sources.home(kind, own) };
      if (!(await sources.history.has(source))) continue;
      inHistory.add(instance.id);
      homes.set(`${source.kind}|${source.home}`, source);
    }
  }
  const { since } = usageSince(options.now, options.days, options.tzOffsetMinutes);
  const records = [
    ...(sources ? await sources.history.read([...homes.values()], options.now) : []),
    ...ownRecords(store.usageRows(since), (id) =>
      inHistory.has(id) ? null : (kinds.get(id) ?? ""),
    ),
  ];
  return summarizeUsage(records, sources ? await sources.prices.table() : new Map(), options);
}
