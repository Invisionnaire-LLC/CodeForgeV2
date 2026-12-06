import { describe, expect, it } from "vitest";
import { cellAt } from "./pointer.ts";

const rect = { left: 100, top: 50, width: 1200, height: 600 };

describe("cellAt", () => {
  it("maps the board's corners to the first and last cell", () => {
    expect(cellAt({ x: 100, y: 50 }, rect)).toEqual({ x: 0, y: 0 });
    expect(cellAt({ x: 1299, y: 649 }, rect)).toEqual({ x: 11, y: 11 });
  });

  it("clamps points outside the board to its edge", () => {
    expect(cellAt({ x: 5000, y: -20 }, rect)).toEqual({ x: 11, y: 0 });
  });

  it("finds the cell under the middle of the board", () => {
    expect(cellAt({ x: 700, y: 350 }, rect)).toEqual({ x: 6, y: 6 });
  });
});
