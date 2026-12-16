import { type Board, type BoardTile, boardProblem } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { asDrawn, foldBoard } from "./folds.ts";

function tile(kinds: string, [x, y, w, h]: readonly [number, number, number, number]): BoardTile {
  const modules = kinds.split(",").map((kind) => ({ id: `m_${kind}`, kind }));
  return { id: `t_${modules[0]?.kind}`, x, y, w, h, modules, active: 0 };
}

/** The chat on the left; to-do, commands and the terminal stacked on the right. */
const STACK: Board = {
  version: 1,
  tiles: [
    tile("chat", [0, 0, 6, 12]),
    tile("todo,changes", [6, 0, 6, 6]),
    tile("commands", [6, 6, 6, 3]),
    tile("terminal", [6, 9, 6, 3]),
  ],
};

const places = (board: Board) =>
  Object.fromEntries(board.tiles.map((t) => [t.id.slice(2), [t.x, t.y, t.w, t.h]]));
const barRows = (rows: readonly boolean[]) => rows.flatMap((bar, y) => (bar ? [y] : []));

describe("folded tiles", () => {
  it("shows the saved board itself when nothing on it is folded", () => {
    expect(foldBoard(STACK, []).board).toBe(STACK);
    expect(foldBoard(STACK, ["t_gone"]).board).toBe(STACK);
    expect(barRows(foldBoard(STACK, []).rows)).toEqual([]);
  });

  it("never folds the chat", () => {
    expect(foldBoard(STACK, ["t_chat"]).board).toBe(STACK);
  });

  it("folds a tile to one row, and the tile below grows up into the rest", () => {
    const { board, rows } = foldBoard(STACK, ["t_todo"]);
    expect(places(board)).toEqual({
      chat: [0, 0, 6, 12],
      todo: [6, 0, 6, 1],
      commands: [6, 1, 6, 8],
      terminal: [6, 9, 6, 3],
    });
    expect(barRows(rows)).toEqual([0]);
    expect(boardProblem(board)).toBeNull();
  });

  it("gives the board at the sizes drawn, which draws the same", () => {
    for (const folded of [["t_todo"], ["t_commands", "t_terminal"], ["t_todo", "t_terminal"]]) {
      const drawn = foldBoard(STACK, folded);
      const sized = asDrawn(STACK, folded);
      expect(sized).toEqual(drawn.board);
      expect(foldBoard(sized, folded)).toEqual(drawn);
    }
    // With a whole column folded, the rows nobody took stay with its last bar, for when it opens.
    const all = asDrawn(STACK, ["t_todo", "t_commands", "t_terminal"]);
    expect(places(all)).toMatchObject({ commands: [6, 1, 6, 1], terminal: [6, 2, 6, 3] });
    expect(asDrawn(STACK, [])).toBe(STACK);
  });

  it("folds the middle of a stack: the tile below takes its rows", () => {
    expect(places(foldBoard(STACK, ["t_commands"]).board)).toMatchObject({
      todo: [6, 0, 6, 6],
      commands: [6, 6, 6, 1],
      terminal: [6, 7, 6, 5],
    });
  });

  it("drops the bar at the bottom of a stack, and the tile above grows down", () => {
    const { board, rows } = foldBoard(STACK, ["t_terminal"]);
    expect(places(board)).toMatchObject({
      commands: [6, 6, 6, 5],
      terminal: [6, 11, 6, 1],
    });
    expect(barRows(rows)).toEqual([11]);
  });

  it("gathers bars next to each other and gives the one open tile the rest", () => {
    expect(places(foldBoard(STACK, ["t_todo", "t_commands"]).board)).toMatchObject({
      todo: [6, 0, 6, 1],
      commands: [6, 1, 6, 1],
      terminal: [6, 2, 6, 10],
    });
    expect(places(foldBoard(STACK, ["t_commands", "t_terminal"]).board)).toMatchObject({
      todo: [6, 0, 6, 10],
      commands: [6, 10, 6, 1],
      terminal: [6, 11, 6, 1],
    });
    expect(places(foldBoard(STACK, ["t_todo", "t_terminal"]).board)).toMatchObject({
      todo: [6, 0, 6, 1],
      commands: [6, 1, 6, 10],
      terminal: [6, 11, 6, 1],
    });
  });

  it("keeps the bars at the top, in their order, when every tile of a stack is folded", () => {
    const { board, rows } = foldBoard(STACK, ["t_terminal", "t_todo", "t_commands"]);
    expect(places(board)).toEqual({
      chat: [0, 0, 6, 12],
      todo: [6, 0, 6, 1],
      commands: [6, 1, 6, 1],
      terminal: [6, 2, 6, 1],
    });
    expect(barRows(rows)).toEqual([0, 1, 2]);
  });

  it("changes heights only: a tile beside a folded one keeps its columns", () => {
    const beside: Board = {
      version: 1,
      tiles: [tile("projects", [0, 0, 3, 12]), tile("chat", [3, 0, 9, 12])],
    };
    expect(places(foldBoard(beside, ["t_projects"]).board)).toEqual({
      projects: [0, 0, 3, 1],
      chat: [3, 0, 9, 12],
    });
  });

  it("leaves cells that were empty before empty", () => {
    const gap: Board = {
      version: 1,
      tiles: [
        tile("chat", [0, 0, 6, 12]),
        tile("todo", [6, 0, 6, 4]),
        tile("terminal", [6, 8, 6, 4]),
      ],
    };
    expect(places(foldBoard(gap, ["t_todo"]).board)).toMatchObject({
      todo: [6, 0, 6, 1],
      terminal: [6, 8, 6, 4],
    });
  });

  it("keeps a bar's row at full height when an open tile has only that row", () => {
    const low: Board = {
      version: 1,
      tiles: [
        tile("chat", [0, 0, 6, 12]),
        tile("usage", [6, 0, 3, 1]),
        tile("todo", [9, 0, 3, 6]),
        tile("terminal", [6, 6, 6, 6]),
      ],
    };
    const { board, rows } = foldBoard(low, ["t_todo"]);
    expect(places(board)).toMatchObject({ usage: [6, 0, 3, 1], todo: [9, 0, 3, 1] });
    expect(barRows(rows)).toEqual([]);
  });
});
