import { type Board, boardProblem } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { removeModule } from "./grid.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";
import { type Side, showBoard, sideOf, sidesOf } from "./sides.ts";

const none: Record<Side, boolean> = { left: false, bottom: false, right: false };
const tileOf = (board: Board, kind: string) =>
  board.tiles.find((t) => t.modules.some((m) => m.kind === kind));
const place = (board: Board, kind: string) => {
  const tile = tileOf(board, kind);
  return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
};
const area = (board: Board) => board.tiles.reduce((sum, t) => sum + t.w * t.h, 0);

describe("board sides", () => {
  it("sorts tiles by where they are from the chat: left, right, else below", () => {
    const side = (board: Board, kind: string) => sideOf(board, tileOf(board, kind)?.id ?? "");
    expect(side(DEFAULT_BOARD, "projects")).toBe("left");
    expect(side(DEFAULT_BOARD, "changes")).toBe("right");
    expect(side(DEFAULT_BOARD, "terminal")).toBe("bottom");
    expect(side(DEFAULT_BOARD, "chat")).toBeNull();
    expect(sidesOf(DEFAULT_BOARD)).toEqual({ left: true, bottom: true, right: true });
    // On Columns everything is beside the chat, which runs the full height: nothing is below it.
    expect(side(PRESETS.columns, "commands")).toBe("left");
    expect(side(PRESETS.columns, "terminal")).toBe("right");
    expect(sidesOf(PRESETS.columns)).toEqual({ left: true, bottom: false, right: true });
  });

  it("shows the saved board itself when nothing is hidden, or the hidden side is empty", () => {
    expect(showBoard(DEFAULT_BOARD, none)).toBe(DEFAULT_BOARD);
    expect(showBoard(PRESETS.columns, { ...none, bottom: true })).toBe(PRESETS.columns);
  });

  it("hides a side and grows the tiles that stay into its space", () => {
    const left = showBoard(DEFAULT_BOARD, { ...none, left: true });
    expect(tileOf(left, "projects")).toBeUndefined();
    expect(place(left, "chat")).toEqual([0, 0, 8, 8]);
    expect(place(left, "changes")).toEqual([8, 0, 4, 8]);
    expect(place(left, "terminal")).toEqual([0, 8, 12, 4]);

    const right = showBoard(DEFAULT_BOARD, { ...none, right: true });
    expect(place(right, "chat")).toEqual([3, 0, 9, 8]);
    expect(place(right, "terminal")).toEqual([3, 8, 9, 4]);

    const bottom = showBoard(DEFAULT_BOARD, { ...none, bottom: true });
    expect(place(bottom, "chat")).toEqual([3, 0, 5, 12]);
    expect(place(bottom, "changes")).toEqual([8, 0, 4, 12]);

    const all = showBoard(DEFAULT_BOARD, { left: true, bottom: true, right: true });
    expect(all.tiles).toHaveLength(1);
    expect(place(all, "chat")).toEqual([0, 0, 12, 12]);
  });

  it("gives a board that follows the board rules and fills the grid, for every combination", () => {
    for (const board of [DEFAULT_BOARD, ...Object.values(PRESETS)]) {
      for (let bits = 0; bits < 8; bits++) {
        const hidden = { left: (bits & 1) > 0, bottom: (bits & 2) > 0, right: (bits & 4) > 0 };
        const shown = showBoard(board, hidden);
        expect(boardProblem(shown)).toBeNull();
        expect(area(shown)).toBe(144);
      }
    }
  });

  it("leaves cells that were already empty alone, and never changes the saved board", () => {
    // The Tiles layout without its usage tile has a 4 × 2 gap right of the chat.
    const usage = tileOf(PRESETS.tiles, "usage")?.modules[0]?.id ?? "";
    const gapped = removeModule(PRESETS.tiles, usage);
    if (!gapped) throw new Error("expected a board");
    const before = JSON.stringify(gapped);
    const shown = showBoard(gapped, { ...none, left: true });
    expect(place(shown, "chat")).toEqual([0, 0, 8, 12]);
    expect(area(shown)).toBe(136);
    expect(JSON.stringify(gapped)).toBe(before);
  });
});
