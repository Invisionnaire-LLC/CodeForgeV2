import { describe, expect, it } from "vitest";
import { cellAt, seamAt, sideAt, zoneAt } from "./pointer.ts";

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

describe("zoneAt", () => {
  it("snaps along the left and right edges: full height in the middle, corners at the ends", () => {
    // The board is 1200 px wide, so the strip is half a column: 50 px.
    expect(zoneAt({ x: 120, y: 350 }, rect)).toBe("left");
    expect(zoneAt({ x: 1280, y: 350 }, rect)).toBe("right");
    expect(zoneAt({ x: 120, y: 60 }, rect)).toBe("top-left");
    expect(zoneAt({ x: 120, y: 640 }, rect)).toBe("bottom-left");
    expect(zoneAt({ x: 1280, y: 60 }, rect)).toBe("top-right");
    expect(zoneAt({ x: 1280, y: 640 }, rect)).toBe("bottom-right");
  });

  it("snaps along the top and bottom edges between the side strips", () => {
    // The top zone is thin, because tile headers sit just under the edge; above the board counts.
    expect(zoneAt({ x: 700, y: 55 }, rect)).toBe("top");
    expect(zoneAt({ x: 700, y: 20 }, rect)).toBe("top");
    expect(zoneAt({ x: 700, y: 70 }, rect)).toBeNull();
    // The board is 600 px tall, so the bottom strip is half a row: 25 px.
    expect(zoneAt({ x: 700, y: 630 }, rect)).toBe("bottom");
    expect(zoneAt({ x: 700, y: 620 }, rect)).toBeNull();
    // In a side strip the corners win.
    expect(zoneAt({ x: 120, y: 55 }, rect)).toBe("top-left");
    expect(zoneAt({ x: 1280, y: 645 }, rect)).toBe("bottom-right");
  });

  it("does not snap away from the edges, and keeps the side strips between 24 and 64 px", () => {
    expect(zoneAt({ x: 160, y: 350 }, rect)).toBeNull();
    expect(zoneAt({ x: 700, y: 350 }, rect)).toBeNull();
    const narrow = { left: 0, top: 0, width: 240, height: 600 };
    expect(zoneAt({ x: 20, y: 300 }, narrow)).toBe("left");
    expect(zoneAt({ x: 30, y: 300 }, narrow)).toBeNull();
    const wide = { left: 0, top: 0, width: 3600, height: 600 };
    expect(zoneAt({ x: 60, y: 300 }, wide)).toBe("left");
    expect(zoneAt({ x: 70, y: 300 }, wide)).toBeNull();
  });
});

describe("sideAt", () => {
  const box = { left: 100, top: 100, width: 400, height: 200 };
  it("names the side of a box the pointer is nearest, measured against the box's own size", () => {
    expect(sideAt({ x: 140, y: 200 }, box)).toBe("left");
    expect(sideAt({ x: 460, y: 200 }, box)).toBe("right");
    expect(sideAt({ x: 300, y: 120 }, box)).toBe("top");
    expect(sideAt({ x: 300, y: 280 }, box)).toBe("bottom");
    // 80 px from the left of 400 is nearer than 50 px from the top of 200.
    expect(sideAt({ x: 180, y: 150 }, box)).toBe("left");
  });
});

describe("seamAt", () => {
  // 600 px tall: a row line every 49.5 px, the one between rows 5 and 6 at y 350. 1200 px wide: a
  // column line every 99.5 px, the one between columns 5 and 6 at x 700.
  it("finds the line between two rows near the gap, and the column the pointer is in", () => {
    expect(seamAt({ x: 350, y: 352 }, rect)).toEqual({ axis: "rows", line: 6, at: 2 });
    expect(seamAt({ x: 350, y: 362 }, rect)).toEqual({ axis: "rows", line: 6, at: 2 });
    expect(seamAt({ x: 350, y: 366 }, rect)).toBeNull();
  });

  it("finds the line between two columns, and the nearer line where two cross", () => {
    expect(seamAt({ x: 702, y: 175 }, rect)).toEqual({ axis: "columns", line: 6, at: 2 });
    expect(seamAt({ x: 702, y: 351 }, rect)).toEqual({ axis: "rows", line: 6, at: 6 });
  });

  it("leaves the board's own edges to docking", () => {
    expect(seamAt({ x: 350, y: 53 }, rect)).toBeNull();
    expect(seamAt({ x: 103, y: 175 }, rect)).toBeNull();
  });
});

describe("with folded rows", () => {
  // The first row is a 34 px bar; the other eleven share the rest of the 600 px.
  const bars = [true];
  it("finds cells and lines where the rows are drawn", () => {
    expect(cellAt({ x: 350, y: 50 + 42 }, rect, bars).y).toBe(0);
    expect(cellAt({ x: 350, y: 50 + 45 }, rect, bars).y).toBe(1);
    expect(cellAt({ x: 350, y: 649 }, rect, bars).y).toBe(11);
    expect(seamAt({ x: 350, y: 50 + 43 }, rect, bars)).toEqual({ axis: "rows", line: 1, at: 2 });
  });
});
