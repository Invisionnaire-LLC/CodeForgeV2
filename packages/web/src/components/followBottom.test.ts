import { describe, expect, it } from "vitest";
import { followsBottom } from "./followBottom.ts";

const at = (scrollTop: number, scrollHeight: number) => ({
  scrollTop,
  scrollHeight,
  clientHeight: 400,
});

describe("the thread follows its newest output (decision 330)", () => {
  it("keeps following when the content grew before its own scroll was heard", () => {
    // Scrolled to the end of 1000; two images loaded before the scroll event came.
    expect(followsBottom(true, 300, at(600, 1300))).toBe(true);
    expect(followsBottom(true, 600, at(600, 1300))).toBe(true);
  });

  it("stops when the reader scrolls up, and not for a nudge at the end", () => {
    expect(followsBottom(true, 600, at(500, 1000))).toBe(false);
    expect(followsBottom(true, 600, at(580, 1000))).toBe(true);
  });

  it("starts again only once the reader is back at the end", () => {
    expect(followsBottom(false, 100, at(300, 1000))).toBe(false);
    expect(followsBottom(false, 300, at(600, 1000))).toBe(true);
  });

  it("keeps following when the content shrinks under it", () => {
    expect(followsBottom(true, 600, at(400, 800))).toBe(true);
  });
});
