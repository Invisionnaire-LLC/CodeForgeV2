import { describe, expect, it } from "vitest";
import { groupOpen } from "./toolCalls.ts";

describe("whether a group of tool calls shows its rows (decisions 223 and 247)", () => {
  it("is open where the device keeps tool calls expanded", () => {
    expect(groupOpen(null, true)).toBe(true);
  });

  it("is folded where the device folds them, running or not", () => {
    expect(groupOpen(null, false)).toBe(false);
  });

  it("a click on the group wins", () => {
    expect(groupOpen(false, true)).toBe(false);
    expect(groupOpen(true, false)).toBe(true);
  });
});
