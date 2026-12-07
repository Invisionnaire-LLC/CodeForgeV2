import { describe, expect, it } from "vitest";
import { shortAge } from "./age.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("shortAge (sidebar thread ages, decision 208)", () => {
  const now = 1_800_000_000_000;
  const ago = (ms: number) => shortAge(now - ms, now);

  it("names the largest whole unit", () => {
    expect(ago(20_000)).toBe("now");
    expect(ago(12 * MINUTE)).toBe("12m");
    expect(ago(59 * MINUTE + 59_000)).toBe("59m");
    expect(ago(3 * HOUR)).toBe("3h");
    expect(ago(9 * DAY)).toBe("9d");
    expect(ago(59 * DAY)).toBe("59d");
    expect(ago(60 * DAY)).toBe("2mo");
    expect(ago(400 * DAY)).toBe("1y");
  });

  it("reads a time in the future as now", () => {
    expect(ago(-5 * MINUTE)).toBe("now");
  });
});
