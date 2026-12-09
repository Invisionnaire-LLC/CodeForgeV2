import type { UsageSummary } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import {
  axisTicks,
  chartAreas,
  limitPace,
  shortCount,
  usageAccounts,
  usageColors,
  usageForAccount,
  usageModels,
  usageProviders,
  usageSeries,
  usageTimes,
  usageTotals,
  usageTypes,
} from "./usageView.ts";

type Bucket = UsageSummary["buckets"][number];
const DAY = 86_400_000;
const since = Date.UTC(2026, 11, 6);
const bucket = (patch: Partial<Bucket>): Bucket => ({
  at: since,
  provider: "claude",
  account: "ins_work",
  model: "opus",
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
  ...patch,
});
const buckets = [
  bucket({
    inputTokens: 100,
    cacheReadTokens: 800,
    outputTokens: 100,
    costUsd: 9,
    inputCostUsd: 1,
    cacheReadCostUsd: 2,
    outputCostUsd: 6,
    savingsUsd: 4,
  }),
  bucket({ at: since + 2 * DAY, cacheWriteTokens: 500, costUsd: 3, cacheWriteCostUsd: 3 }),
  bucket({ provider: "codex", account: "ins_codex", model: "gpt", inputTokens: 4000, costUsd: 2 }),
  bucket({
    provider: "codex",
    account: "ins_codex",
    model: "review",
    outputTokens: 50,
    unpricedTokens: 50,
  }),
];
const summary: UsageSummary = {
  since,
  bucketMs: DAY,
  buckets,
  providers: [
    { provider: "claude", sessions: 3 },
    { provider: "codex", sessions: 1 },
  ],
  accounts: [
    { account: "ins_codex", provider: "codex", sessions: 1 },
    { account: "ins_work", provider: "claude", sessions: 3 },
  ],
};

describe("the Usage window's figures (decisions 227, 229)", () => {
  it("writes counts to three figures", () => {
    expect(
      [0, 950, 1000, 88_849, 888_000, 999_800, 39_800_000, 182_000_000, 3_180_000_000].map(
        shortCount,
      ),
    ).toEqual(["0", "950", "1.00K", "88.8K", "888K", "1.00M", "39.8M", "182M", "3.18B"]);
  });

  it("adds the period up", () => {
    expect(usageTotals(buckets)).toMatchObject({
      tokens: 5550,
      inputTokens: 4100,
      cacheReadTokens: 800,
      cacheWriteTokens: 500,
      outputTokens: 150,
      costUsd: 14,
      savingsUsd: 4,
      unpricedTokens: 50,
    });
  });

  it("splits the period by kind of token, with an undivided cost as its own part", () => {
    const totals = usageTotals(buckets);
    expect(usageTypes(totals, "tokens")).toEqual([
      { type: "input", value: 4100 },
      { type: "cacheRead", value: 800 },
      { type: "cacheWrite", value: 500 },
      { type: "output", value: 150 },
    ]);
    expect(usageTypes(totals, "cost")).toEqual([
      { type: "input", value: 1 },
      { type: "cacheRead", value: 2 },
      { type: "cacheWrite", value: 3 },
      { type: "output", value: 6 },
      // Codex's two dollars came with no division.
      { type: "other", value: 2 },
    ]);
    expect(usageTypes(usageTotals([]), "cost")).toEqual([]);
  });

  it("ranks the providers by the metric shown", () => {
    expect(
      usageProviders(summary, "cost").map((p) => [
        p.provider,
        p.sessions,
        p.costUsd,
        +p.share.toFixed(3),
      ]),
    ).toEqual([
      ["claude", 3, 12, 0.857],
      ["codex", 1, 2, 0.143],
    ]);
    expect(usageProviders(summary, "tokens").map((p) => [p.provider, p.tokens])).toEqual([
      ["codex", 4050],
      ["claude", 1500],
    ]);
  });

  it("gives each provider a colour that does not depend on its rank", () => {
    const colors = usageColors(["codex", "acp:b", "claude", "acp:a", ""]);
    expect(colors).toEqual({
      "": "var(--text-muted)",
      "acp:a": "#338ced",
      "acp:b": "#00a888",
      claude: "#d97757",
      codex: "var(--text)",
    });
    expect(usageColors(["acp:b", "acp:a"])["acp:a"]).toBe(colors["acp:a"]);
  });

  it("lists every day up to now for the chart, empty ones included", () => {
    const now = since + 2 * DAY + 3_600_000;
    expect(usageSeries(summary, now, "cost", ["claude", "codex"])).toEqual([
      { at: since, values: [9, 2] },
      { at: since + DAY, values: [0, 0] },
      { at: since + 2 * DAY, values: [3, 0] },
    ]);
    expect(usageSeries(summary, now, "tokens", ["codex"]).map((row) => row.values)).toEqual([
      [4050],
      [0],
      [0],
    ]);
  });

  it("ranks the models, and marks the ones no price is known for", () => {
    expect(
      usageModels(buckets, "cost").map((m) => [m.model, m.costUsd, m.tokens, m.priced]),
    ).toEqual([
      ["opus", 12, 1500, true],
      ["gpt", 2, 4000, true],
      ["review", 0, 50, false],
    ]);
    expect(usageModels(buckets, "tokens")[0]).toMatchObject({ model: "gpt", share: 4000 / 5550 });
  });

  it("lists the days with activity, the newest first", () => {
    expect(usageTimes(summary, ["claude", "codex"])).toEqual([
      { at: since + 2 * DAY, costs: [3, 0], costUsd: 3, tokens: 500 },
      { at: since, costs: [9, 2], costUsd: 11, tokens: 5050 },
    ]);
  });
});

describe("the Usage chart's geometry", () => {
  it("picks round values for the axis, up to at least the largest", () => {
    expect(axisTicks(210)).toEqual([0, 100, 200, 300]);
    expect(axisTicks(300)).toEqual([0, 100, 200, 300]);
    expect(axisTicks(0.42)).toEqual([0, 0.2, 0.4, 0.6000000000000001]);
    expect(axisTicks(770_000_000)).toEqual([0, 500_000_000, 1_000_000_000]);
    expect(axisTicks(0)).toEqual([0]);
  });

  it("draws each series as a line across the whole width, with the area under it", () => {
    const [first, second, ...rest] = chartAreas(
      [
        [10, 0],
        [20, 20],
        [0, 10],
      ],
      40,
      300,
      100,
    );
    expect(rest).toEqual([]);
    // The first series starts a quarter up at the left edge and ends on the floor at the right.
    expect(first?.line.startsWith("M0,75C")).toBe(true);
    expect(first?.line.endsWith(" 300,100")).toBe(true);
    expect(first?.area).toBe(`${first?.line}L300,100L0,100Z`);
    // The second is drawn from the floor too, not on top of the first.
    expect(second?.line.startsWith("M0,100C")).toBe(true);
    expect(second?.line.endsWith(" 300,75")).toBe(true);
  });

  it("never swings past the values it joins", () => {
    const shapes = chartAreas([[0], [0], [40], [0], [0]], 40, 400, 100);
    const ys = [...(shapes[0]?.line.matchAll(/,(-?[\d.]+)/g) ?? [])].map((m) => Number(m[1]));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...ys)).toBeLessThanOrEqual(100);
  });

  it("draws nothing without two points or a scale", () => {
    expect(chartAreas([[1]], 10, 100, 100)).toEqual([]);
    expect(chartAreas([[0], [0]], 0, 100, 100)).toEqual([]);
  });
});

describe("a usage window's pace", () => {
  const HOUR = 3_600_000;
  // A five-hour window with two hours gone.
  const limit = { windowMinutes: 300, usedPercent: 40, exceeded: false, resetAt: 3 * HOUR };

  it("compares the share used with the share of the window's time gone", () => {
    expect(limitPace(limit, 0)).toEqual({ elapsed: 0.4, pace: "on" });
    expect(limitPace({ ...limit, usedPercent: 46 }, 0)?.pace).toBe("ahead");
    expect(limitPace({ ...limit, usedPercent: 34 }, 0)?.pace).toBe("under");
    expect(limitPace({ ...limit, usedPercent: null, exceeded: true }, 0)?.pace).toBe("ahead");
  });

  it("has none without a length or a reset time, and stays inside the window", () => {
    expect(limitPace({ ...limit, windowMinutes: null }, 0)).toBeNull();
    expect(limitPace({ ...limit, resetAt: null }, 0)).toBeNull();
    expect(limitPace({ ...limit, resetAt: 9 * HOUR }, 0)?.elapsed).toBe(0);
    expect(limitPace(limit, 4 * HOUR)?.elapsed).toBe(1);
  });
});

describe("usageAccounts (decision 267)", () => {
  it("adds each account up, with its provider and sessions, the largest first", () => {
    expect(usageAccounts(summary, "cost")).toEqual([
      {
        account: "ins_work",
        provider: "claude",
        sessions: 3,
        costUsd: 12,
        tokens: 1500,
        share: 12 / 14,
      },
      {
        account: "ins_codex",
        provider: "codex",
        sessions: 1,
        costUsd: 2,
        tokens: 4050,
        share: 2 / 14,
      },
    ]);
    expect(usageAccounts(summary, "tokens")[0]?.account).toBe("ins_codex");
  });
});

describe("usageForAccount (decision 268)", () => {
  it("narrows every figure to one account, and leaves them all for every account", () => {
    expect(usageForAccount(summary, null)).toBe(summary);
    const codex = usageForAccount(summary, "ins_codex");
    expect(codex.buckets.map((b) => b.model)).toEqual(["gpt", "review"]);
    expect(codex.providers).toEqual([{ provider: "codex", sessions: 1 }]);
    expect(usageTotals(codex.buckets).costUsd).toBe(2);
    expect(usageForAccount(summary, "ins_gone").buckets).toEqual([]);
  });

  it("keeps an unknown account's providers apart", () => {
    const unknown = usageForAccount(
      {
        ...summary,
        buckets: [bucket({ account: "" }), bucket({ account: "", provider: "codex" })],
        accounts: [
          { account: "", provider: "claude", sessions: 2 },
          { account: "", provider: "codex", sessions: 1 },
        ],
      },
      "",
    );
    expect(unknown.providers).toEqual([
      { provider: "claude", sessions: 2 },
      { provider: "codex", sessions: 1 },
    ]);
    expect(usageAccounts(unknown, "cost")[0]?.sessions).toBe(3);
  });
});
