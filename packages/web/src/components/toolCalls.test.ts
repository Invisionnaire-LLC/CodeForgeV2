import { describe, expect, it } from "vitest";
import { groupOpen } from "./toolCalls.ts";

describe("whether a group of tool calls shows its rows (decision 223)", () => {
  it("stays open after it finishes where the device keeps tool calls expanded", () => {
    expect(groupOpen(null, false, true)).toBe(true);
  });

  it("folds once finished where the device folds them, and is open while one runs", () => {
    expect(groupOpen(null, false, false)).toBe(false);
    expect(groupOpen(null, true, false)).toBe(true);
  });

  it("a click on the group wins over both", () => {
    expect(groupOpen(false, true, true)).toBe(false);
    expect(groupOpen(true, false, false)).toBe(true);
  });
});
