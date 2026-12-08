import { describe, expect, it } from "vitest";
import { parseRateTable, priceUsage } from "./pricing.ts";
import type { UsageRecord } from "./records.ts";

const record = (patch: Partial<UsageRecord>): UsageRecord => ({
  provider: "claude",
  at: 0,
  model: "claude-opus-5-5",
  session: "s",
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
const M = 1_000_000;
const opus = {
  input_cost_per_token: 5 / M,
  output_cost_per_token: 25 / M,
  cache_read_input_token_cost: 0.5 / M,
  cache_creation_input_token_cost: 6.25 / M,
  cache_creation_input_token_cost_above_1hr: 10 / M,
};

describe("pricing at published rates (decision 229)", () => {
  it("prices each kind of token at its own rate", () => {
    const table = parseRateTable({ "claude-opus-5-5": opus });
    const priced = priceUsage(
      table,
      record({ input: M, cacheRead: 2 * M, cacheWrite: 3 * M, cacheWrite1h: M, output: M }),
    );
    expect(priced?.parts).toEqual({
      input: 5,
      cacheRead: 1,
      // Two million kept five minutes, one million kept an hour.
      cacheWrite: expect.closeTo(22.5),
      output: 25,
    });
    expect(priced?.costUsd).toBeCloseTo(53.5);
    // Two million tokens read at 0.50 instead of 5.00.
    expect(priced?.savingsUsd).toBeCloseTo(9);
  });

  it("uses the input rate for cache rates a model does not publish", () => {
    const table = parseRateTable({
      m: { input_cost_per_token: 2 / M, output_cost_per_token: 4 / M },
    });
    const priced = priceUsage(table, record({ model: "m", cacheRead: M, cacheWrite: M }));
    expect(priced?.parts).toMatchObject({ cacheRead: 2, cacheWrite: 2 });
    expect(priced?.savingsUsd).toBe(0);
  });

  it("leaves out a model missing a rate, and does not price placeholders or family names", () => {
    const table = parseRateTable({
      half: { input_cost_per_token: 1 / M },
      opus,
      text: "not an entry",
    });
    expect(priceUsage(table, record({ model: "half", input: M }))).toBeNull();
    expect(priceUsage(table, record({ model: "opus", input: M }))).toBeNull();
    expect(priceUsage(table, record({ model: "<synthetic>", input: M }))).toBeNull();
    expect(priceUsage(parseRateTable(null), record({ input: M }))).toBeNull();
  });

  it("finds a model whatever its case or bracketed variant, and by a provider's entry", () => {
    const table = parseRateTable({
      "anthropic/claude-opus-5-5": opus,
      "reseller/claude-opus-5-5": { ...opus, input_cost_per_token: 9 / M },
      "openai/gpt-6": { input_cost_per_token: 1 / M, output_cost_per_token: 2 / M },
      "a/shared": { input_cost_per_token: 1 / M, output_cost_per_token: 2 / M },
      "b/shared": { input_cost_per_token: 3 / M, output_cost_per_token: 2 / M },
    });
    // The maker's own price, not the reseller's.
    expect(priceUsage(table, record({ model: "Claude-Opus-5-5[1m]", input: M }))?.costUsd).toBe(5);
    expect(priceUsage(table, record({ model: "gpt-6", input: M }))?.costUsd).toBe(1);
    // Two resellers that disagree price nothing.
    expect(priceUsage(table, record({ model: "shared", input: M }))).toBeNull();
  });

  it("prices fast requests and long prompts at their own rates", () => {
    const table = parseRateTable({
      "claude-opus-5-5": { ...opus, provider_specific_entry: { fast: 6 } },
      "gpt-6": {
        input_cost_per_token: 1 / M,
        output_cost_per_token: 2 / M,
        input_cost_per_token_priority: 2 / M,
        output_cost_per_token_priority: 4 / M,
        input_cost_per_token_above_200k_tokens: 3 / M,
      },
    });
    expect(priceUsage(table, record({ input: M, speed: "fast" }))?.costUsd).toBeCloseTo(30);
    expect(
      priceUsage(table, record({ model: "gpt-6", input: 100_000, speed: "fast" }))?.costUsd,
    ).toBeCloseTo(0.2);
    const long = priceUsage(table, record({ model: "gpt-6", input: 300_000, output: M }));
    expect(long?.parts).toMatchObject({ input: expect.closeTo(0.9), output: 2 });
  });

  it("keeps a cost the agent reported, divided the way the rates divide it", () => {
    const table = parseRateTable({ "claude-opus-5-5": opus });
    const priced = priceUsage(table, record({ input: M, output: M, reportedCostUsd: 3 }));
    expect(priced?.costUsd).toBe(3);
    expect(priced?.parts).toMatchObject({
      input: expect.closeTo(0.5),
      output: expect.closeTo(2.5),
    });
    expect(priceUsage(table, record({ model: "other", reportedCostUsd: 3 }))).toEqual({
      costUsd: 3,
      parts: null,
      savingsUsd: 0,
    });
  });
});
