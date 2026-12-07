import { describe, expect, it } from "vitest";
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, sidebarWidth } from "./sidebarWidth.ts";

describe("the fixed sidebar's width (decision 219)", () => {
  it("keeps a width between its limits, in whole pixels", () => {
    expect(sidebarWidth(320)).toBe(320);
    expect(sidebarWidth(300.6)).toBe(301);
    expect(sidebarWidth(40)).toBe(SIDEBAR_MIN);
    expect(sidebarWidth(4000)).toBe(SIDEBAR_MAX);
  });

  it("falls back to the default for what is not a width", () => {
    expect(sidebarWidth(null)).toBe(SIDEBAR_DEFAULT);
    expect(sidebarWidth("")).toBe(SIDEBAR_DEFAULT);
    expect(sidebarWidth("wide")).toBe(SIDEBAR_DEFAULT);
    expect(sidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT);
    // What the browser kept is text.
    expect(sidebarWidth("340")).toBe(340);
  });
});
