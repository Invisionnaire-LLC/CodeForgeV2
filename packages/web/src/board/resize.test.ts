import { type Board, type BoardTile, boardProblem } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { foldBoard } from "./folds.ts";
import { gapHandles, type ResizeHandle, savedSeam } from "./grid.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";
import { gridLines } from "./pointer.ts";
import { resizer } from "./resize.ts";
import { showBoard } from "./sides.ts";

function tile(kind: string, [x, y, w, h]: readonly [number, number, number, number]): BoardTile {
  return { id: kind, x, y, w, h, modules: [{ id: `m_${kind}`, kind }], active: 0 };
}

/** The chat on the left; four modules stacked on the right. */
const STACK: Board = {
  version: 1,
  tiles: [
    tile("chat", [0, 0, 6, 12]),
    tile("todo", [6, 0, 6, 3]),
    tile("commands", [6, 3, 6, 3]),
    tile("changes", [6, 6, 6, 3]),
    tile("subagents", [6, 9, 6, 3]),
  ],
};
const SIZE = { width: 1206, height: 1206 };
const shown = { left: false, bottom: false, right: false };

const drawWith =
  (folded: readonly string[], hidden = shown) =>
  (board: Board) =>
    foldBoard(showBoard(board, hidden), folded);
const at = (board: Board, id: string) => {
  const found = board.tiles.find((t) => t.id === id);
  return found && [found.x, found.y, found.w, found.h];
};
/** Drags a handle to a line of an even grid, and gives the saved board and the one drawn. */
function drag(
  board: Board,
  draw: ReturnType<typeof drawWith>,
  id: string,
  handle: ResizeHandle,
  to: { x?: number; y?: number },
) {
  const px = (line = 0) => line * 100 + 3;
  const next = resizer(board, draw).resize(id, handle, { x: px(to.x), y: px(to.y) }, SIZE);
  expect(boardProblem(next)).toBeNull();
  return { next, drawn: draw(next) };
}

describe("resizing the board as drawn", () => {
  it("moves the edge held to the nearest line when nothing is folded", () => {
    const { next } = drag(DEFAULT_BOARD, drawWith([]), "t_chat", "e", { x: 9 });
    expect(at(next, "t_chat")).toEqual([3, 0, 6, 8]);
    expect(at(next, "t_work")).toEqual([9, 0, 3, 8]);
    const corner = drag(DEFAULT_BOARD, drawWith([]), "t_chat", "se", { x: 9, y: 7 }).next;
    expect(at(corner, "t_chat")).toEqual([3, 0, 6, 7]);
  });

  it("goes as far as there is room when dragged past it, not back to where it was", () => {
    const { next } = drag(DEFAULT_BOARD, drawWith([]), "t_chat", "e", { x: 12 });
    expect(at(next, "t_chat")).toEqual([3, 0, 6, 8]);
  });

  it("keeps the same board when the pointer is where the edge is", () => {
    expect(drag(STACK, drawWith([]), "changes", "n", { y: 6 }).next).toBe(STACK);
  });

  it("resizes beside a folded tile, which stays folded", () => {
    const draw = drawWith(["todo"]);
    expect(at(draw(STACK).board, "commands")).toEqual([6, 1, 6, 5]);
    // The border between commands and changes goes up, past where the saved to-do list ends.
    const { next, drawn } = drag(STACK, draw, "changes", "n", { y: 3 });
    expect(at(drawn.board, "todo")).toEqual([6, 0, 6, 1]);
    const top = at(drawn.board, "changes")?.[1] ?? 0;
    expect(Math.abs((gridLines(SIZE.height, 12, drawn.rows)[top] ?? 0) - 303)).toBeLessThan(60);
    expect(next).not.toBe(STACK);
  });

  it("moves a folded tile's bar with the border it is on, both ways", () => {
    const draw = drawWith(["changes"]);
    expect(at(draw(STACK).board, "changes")).toEqual([6, 6, 6, 1]);
    for (const [id, side] of [
      ["commands", "s"],
      ["changes", "n"],
      ["changes", "s"],
      ["subagents", "n"],
    ] as const) {
      const down = drag(STACK, draw, id, side, { y: 8 }).drawn.board;
      expect(at(down, "commands")?.[3]).toBeGreaterThan(3);
      const up = drag(STACK, draw, id, side, { y: 4 }).drawn.board;
      expect(at(up, "subagents")?.[3]).toBeGreaterThan(5);
      for (const board of [down, up]) expect(at(board, "changes")?.[3]).toBe(1);
    }
  });

  it("resizes while a side is hidden", () => {
    const draw = drawWith([], { ...shown, left: true });
    const { next, drawn } = drag(PRESETS.columns, draw, "t_chat", "e", { x: 8 });
    expect(at(drawn.board, "t_chat")).toEqual([0, 0, 8, 12]);
    expect(at(drawn.board, "t_work")).toEqual([8, 0, 4, 6]);
    // The hidden side keeps its place.
    expect(at(next, "t_projects")).toEqual([0, 0, 3, 8]);
  });

  it("offers no handle between bars that cannot move", () => {
    const draw = drawWith(["todo", "commands"]);
    const { moves } = resizer(STACK, draw);
    const handles = gapHandles(draw(STACK).board.tiles, moves).map(
      (g) => `${g.tileId}:${g.handle}`,
    );
    expect(handles).not.toContain("todo:s");
    expect(handles).not.toContain("commands:s");
    expect(handles).not.toContain("changes:n");
    expect(handles).toContain("changes:s");
    expect(handles).toContain("chat:e");
  });

  it("finds a drawn border on the saved board", () => {
    const { board } = drawWith(["todo"])(STACK);
    expect(savedSeam(STACK, board, { axis: "rows", line: 1, at: 8 })).toEqual({
      axis: "rows",
      line: 3,
      at: 6,
    });
    expect(savedSeam(STACK, board, { axis: "rows", line: 3, at: 8 })).toBeNull();
  });
});
