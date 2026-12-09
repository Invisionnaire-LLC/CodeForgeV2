import { describe, expect, it } from "vitest";
import { windowName } from "./UsageLimits.tsx";

describe("windowName", () => {
  it("names the 5-hour and weekly windows, and a model's own weekly one apart (decision 255)", () => {
    expect(windowName({ id: "five_hour", windowMinutes: 300 })).toBe("5-hour");
    expect(windowName({ id: "seven_day", windowMinutes: 10_080 })).toBe("Weekly");
    expect(windowName({ id: "seven_day_opus", windowMinutes: 10_080 })).toBe("Weekly · Opus");
    expect(windowName({ id: "overage", windowMinutes: null })).toBe("Limit");
  });
});
