import type { UsageLimit } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { mergeLimits } from "./instance.ts";

const limit = (id: string, usedPercent: number | null, over: Partial<UsageLimit> = {}) => ({
  id,
  windowMinutes: id === "five_hour" ? 300 : 10_080,
  usedPercent,
  exceeded: false,
  resetAt: 1_000,
  ...over,
});

describe("mergeLimits (decision 256)", () => {
  it("keeps the fetched share when a turn reports the window without one", () => {
    const fetched = [limit("five_hour", 12), limit("seven_day", 43)];
    const merged = mergeLimits(fetched, [limit("seven_day", null, { resetAt: 2_000 })]);
    expect(merged).toEqual([limit("five_hour", 12), limit("seven_day", 43, { resetAt: 2_000 })]);
  });

  it("takes a turn's share and a reached limit, and adds windows it did not know", () => {
    const merged = mergeLimits(
      [limit("seven_day", 43)],
      [limit("seven_day", 100, { exceeded: true }), limit("five_hour", 7)],
    );
    expect(merged).toEqual([limit("seven_day", 100, { exceeded: true }), limit("five_hour", 7)]);
  });

  it("is the turn's report when nothing was stored", () => {
    expect(mergeLimits([], [limit("seven_day", null)])).toEqual([limit("seven_day", null)]);
  });
});
