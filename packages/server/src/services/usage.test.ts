import { describe, expect, it } from "vitest";
import { parseRateTable } from "../usage/pricing.ts";
import type { UsageRecord } from "../usage/records.ts";
import { byRun, ownRecords, readUsage, summarizeUsage, usageSince } from "./usage.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
// 2026-12-08 15:30 UTC.
const now = Date.UTC(2026, 11, 8, 15, 30);
const options = { now, days: 7, tzOffsetMinutes: 0 };
const row = (
  at: number,
  payload: object,
  instanceId = "ins_a",
  threadModel: string | null = null,
) => ({
  at,
  threadId: "thr_1",
  instanceId,
  threadModel,
  payload: JSON.stringify(payload),
});
const record = (patch: Partial<UsageRecord>): UsageRecord => ({
  provider: "claude",
  at: Date.UTC(2026, 11, 8, 9),
  model: "opus-5",
  session: "s1",
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cacheWrite1h: 0,
  output: 0,
  speed: "standard",
  reportedCostUsd: null,
  key: null,
  ...patch,
});
// One dollar a million tokens in, ten out, ten cents read from the cache.
const table = parseRateTable({
  "opus-5": {
    input_cost_per_token: 1e-6,
    output_cost_per_token: 1e-5,
    cache_read_input_token_cost: 1e-7,
    cache_creation_input_token_cost: 2e-6,
  },
});

describe("usage summary (decisions 227, 229)", () => {
  it("covers the past 24 hours by the hour, and longer periods from local midnight", () => {
    expect(usageSince(now, 1, 0)).toEqual({ since: Date.UTC(2026, 11, 7, 16), bucketMs: HOUR });
    expect(usageSince(now, 7, 0)).toEqual({ since: Date.UTC(2026, 11, 2), bucketMs: DAY });
    // Five hours behind UTC: the local day began at 05:00 UTC.
    expect(usageSince(now, 7, 300)).toEqual({ since: Date.UTC(2026, 11, 2, 5), bucketMs: DAY });
  });

  it("adds up requests of one day, provider and model, priced by kind of token", () => {
    const summary = summarizeUsage(
      [
        record({ input: 1_000_000, cacheRead: 2_000_000, output: 100_000 }),
        record({ at: Date.UTC(2026, 11, 8, 11), cacheWrite: 500_000, session: "s2" }),
        record({ at: Date.UTC(2026, 11, 7, 23), input: 10, model: "sonnet" }),
        record({ at: Date.UTC(2026, 11, 1, 23), input: 99 }),
      ],
      table,
      options,
    );
    expect(summary.buckets).toEqual([
      expect.objectContaining({
        at: Date.UTC(2026, 11, 7),
        model: "sonnet",
        inputTokens: 10,
        costUsd: 0,
        unpricedTokens: 10,
      }),
      {
        at: Date.UTC(2026, 11, 8),
        provider: "claude",
        account: "",
        model: "opus-5",
        inputTokens: 1_000_000,
        cacheReadTokens: 2_000_000,
        cacheWriteTokens: 500_000,
        outputTokens: 100_000,
        costUsd: expect.closeTo(3.2),
        inputCostUsd: expect.closeTo(1),
        cacheReadCostUsd: expect.closeTo(0.2),
        cacheWriteCostUsd: expect.closeTo(1),
        outputCostUsd: expect.closeTo(1),
        // Two million tokens read at ten cents instead of a dollar.
        savingsUsd: expect.closeTo(1.8),
        unpricedTokens: 0,
      },
    ]);
  });

  it("counts a session once per provider, however many days it spans", () => {
    const summary = summarizeUsage(
      [
        record({ session: "s1" }),
        record({ session: "s1", at: Date.UTC(2026, 11, 6, 9) }),
        record({ session: "s2" }),
        record({ session: "s1", provider: "codex" }),
        record({ session: "old", at: Date.UTC(2026, 10, 1) }),
      ],
      table,
      options,
    );
    expect(summary.providers).toEqual([
      { provider: "claude", sessions: 2 },
      { provider: "codex", sessions: 1 },
    ]);
    // An account's sessions are counted per provider too, so one not known keeps them apart.
    expect(summary.accounts).toEqual([
      { account: "", provider: "claude", sessions: 2 },
      { account: "", provider: "codex", sessions: 1 },
    ]);
  });

  it("starts a day at the user's midnight", () => {
    // 03:00 UTC on the 8th is still the 7th five hours behind UTC.
    const summary = summarizeUsage([record({ at: Date.UTC(2026, 11, 8, 3) })], table, {
      ...options,
      tzOffsetMinutes: 300,
    });
    expect(summary.buckets.map((b) => b.at)).toEqual([Date.UTC(2026, 11, 7, 5)]);
  });

  it("keeps a cost the agent reported, with no division when the model has no rates", () => {
    const [bucket] = summarizeUsage(
      [record({ model: "mystery", input: 100, reportedCostUsd: 0.5 })],
      table,
      options,
    ).buckets;
    expect(bucket).toMatchObject({ costUsd: 0.5, inputCostUsd: 0, unpricedTokens: 0 });
  });
});

describe("CodeForge's own runs as requests (decision 229)", () => {
  const at = Date.UTC(2026, 11, 8, 9);

  it("takes the cached input out of a run's input figure", () => {
    const rows = [
      row(at, {
        inputTokens: 1000,
        outputTokens: 50,
        costUsd: 0.25,
        debug: { sessionModel: "opus-5", cacheReadTokens: 800, cacheWriteTokens: 150 },
      }),
    ];
    expect(ownRecords(rows, () => "acp:gemini")).toEqual([
      record({
        provider: "acp:gemini",
        account: "ins_a",
        at,
        session: "thr_1",
        input: 50,
        cacheRead: 800,
        cacheWrite: 150,
        output: 50,
        reportedCostUsd: 0.25,
      }),
    ]);
  });

  it("uses the thread's model when the agent named none, and skips unreadable records", () => {
    const rows = [
      row(at, { inputTokens: 10, outputTokens: 1 }, "ins_a", "gpt"),
      row(at, { inputTokens: 10, outputTokens: 1 }),
      { ...row(at, {}), payload: "not json" },
    ];
    expect(ownRecords(rows, () => "codex").map((r) => [r.model, r.reportedCostUsd])).toEqual([
      ["gpt", null],
      ["", null],
    ]);
  });

  it("leaves out the runs of an account whose history has them", () => {
    const rows = [row(at, { inputTokens: 10 }, "ins_a"), row(at, { inputTokens: 20 }, "ins_b")];
    const records = ownRecords(rows, (id) => (id === "ins_a" ? null : "replay"));
    expect(records.map((r) => r.input)).toEqual([20]);
  });
});

describe("where the Usage window's figures come from (decision 229)", () => {
  const at = Date.UTC(2026, 11, 8, 9);
  const instance = (id: string, kind: string, homeDir: string | null = null) => ({
    id,
    kind,
    homeDir,
  });
  const store = (instances: ReturnType<typeof instance>[]) => ({
    instances: () => instances,
    usageRows: () => [
      row(at, { inputTokens: 5 }, "ins_claude"),
      row(at, { inputTokens: 7 }, "ins_acp"),
      row(at, { inputTokens: 11 }, "ins_gone"),
    ],
  });
  const sources = (existing: string[]) => {
    const read: string[][] = [];
    return {
      read,
      history: {
        has: async (source: { home: string }) => existing.includes(source.home),
        read: async (homes: readonly { kind: string; home: string }[]) => {
          read.push(homes.map((h) => `${h.kind}:${h.home}`));
          return homes.length > 0 ? [record({ input: 1000 })] : [];
        },
      },
      prices: { table: async () => table },
      home: (kind: string, homeDir: string | null) => homeDir ?? `/home/.${kind}`,
    };
  };

  it("reads a CLI's history once per home, and CodeForge's own runs for the other accounts", async () => {
    const from = sources(["/home/.claude"]);
    const summary = await readUsage(
      store([
        instance("ins_claude", "claude"),
        instance("ins_claude_2", "claude"),
        instance("ins_codex", "codex"),
        instance("ins_acp", "acp:gemini"),
      ]),
      from,
      options,
    );
    expect(from.read).toEqual([["claude:/home/.claude"]]);
    expect(summary.buckets.map((b) => [b.provider, b.inputTokens])).toEqual([
      // A removed account's runs stay, under no provider.
      ["", 11],
      ["acp:gemini", 7],
      // The history's figure, not the run CodeForge recorded for the same account.
      ["claude", 1000],
    ]);
  });

  it("reads an ACP wrapper of Claude Code from Claude Code's default home", async () => {
    const from = sources(["/home/.claude"]);
    const summary = await readUsage(
      store([instance("ins_acp", "acp:claude-acp", "/elsewhere")]),
      from,
      options,
    );
    expect(from.read).toEqual([["claude:/home/.claude"]]);
    // The wrapper's own run (7) is in that history already.
    expect(summary.buckets.map((b) => [b.provider, b.inputTokens])).toEqual([
      ["", 16],
      ["claude", 1000],
    ]);
  });

  it("falls back to CodeForge's own runs when an account's history folder is not there", async () => {
    const summary = await readUsage(
      store([instance("ins_claude", "claude")]),
      sources([]),
      options,
    );
    expect(summary.buckets.map((b) => [b.provider, b.inputTokens])).toEqual([
      ["", 18],
      ["claude", 5],
    ]);
  });

  it("works from the database alone when nothing else is given", async () => {
    const summary = await readUsage(store([instance("ins_acp", "acp:gemini")]), undefined, options);
    expect(summary.buckets.map((b) => b.inputTokens)).toEqual([16, 7]);
  });
});

describe("usage by account (decision 267)", () => {
  const at = Date.UTC(2026, 11, 8, 9);
  it("counts a home's requests under its account, and a run's under the account that ran it", async () => {
    const history = [
      // Carried into both folders: the run on ins_work made it, read from either.
      record({ at, session: "conv", key: "k1", input: 100, account: "ins_personal" }),
      // Outside any CodeForge run: the folder's account.
      record({ at: at - 3_600_000, session: "conv", key: "k2", input: 7, account: "ins_personal" }),
    ];
    const runs = [
      { session: "conv", startedAt: at - 1000, endedAt: at + 1000, instanceId: "ins_work" },
    ];
    expect(byRun(history, runs, at).map((r) => [r.input, r.account])).toEqual([
      [100, "ins_work"],
      [7, "ins_personal"],
    ]);
    const summary = summarizeUsage(byRun(history, runs, at), table, options);
    expect(summary.accounts).toEqual([
      { account: "ins_personal", provider: "claude", sessions: 1 },
      { account: "ins_work", provider: "claude", sessions: 1 },
    ]);
  });

  it("reads each home under the account it belongs to, the CLI's own over a wrapper", async () => {
    const read: { home: string; account?: string }[] = [];
    const summary = await readUsage(
      {
        instances: () => [
          { id: "ins_acp", kind: "acp:claude-acp", homeDir: null },
          { id: "ins_claude", kind: "claude", homeDir: null },
          { id: "ins_work", kind: "claude", homeDir: "/home/.claude-work" },
        ],
        usageRows: () => [],
        usageRuns: () => [],
      },
      {
        history: {
          has: async () => true,
          read: async (homes) => {
            read.push(...homes);
            return homes.map((h) =>
              record({ at, session: h.home, key: h.home, account: h.account ?? "" }),
            );
          },
        },
        prices: { table: async () => table },
        home: (kind: string, homeDir: string | null) => homeDir ?? `/home/.${kind}`,
      },
      options,
    );
    expect(read.map((h) => [h.home, h.account])).toEqual([
      ["/home/.claude", "ins_claude"],
      ["/home/.claude-work", "ins_work"],
    ]);
    expect(summary.accounts.map((a) => a.account)).toEqual(["ins_claude", "ins_work"]);
  });
});
