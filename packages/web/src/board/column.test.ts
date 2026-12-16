import { type Board, type BoardTile, boardProblem } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { columnDrop } from "./column.ts";
import { foldBoard } from "./folds.ts";
import { combine, reshapeTile, withRoom } from "./grid.ts";
import { gridLines } from "./pointer.ts";
import { resizer } from "./resize.ts";

function tile(id: string, kinds: string, x: number, y: number, w: number, h: number): BoardTile {
  const modules = kinds.split(",").map((kind) => ({ id: `m_${kind}`, kind }));
  return { id, x, y, w, h, modules, active: 0 };
}

/** The layout reported on 2026-12-15: a full column on the right, most of it folded. */
const BOARD: Board = {
  version: 1,
  tiles: [
    tile("projects", "projects", 0, 0, 2, 12),
    tile("chat", "chat", 2, 0, 7, 12),
    tile("work", "changes,todo", 9, 0, 3, 5),
    tile("terminal", "terminal", 9, 10, 3, 2),
    tile("usage", "usage", 9, 9, 3, 1),
    tile("mcp", "mcp", 9, 7, 3, 2),
    tile("agents", "subagents", 9, 5, 3, 2),
  ],
};
const FOLDED = ["agents", "mcp", "terminal"];
const BOX = { left: 0, top: 0, width: 1720, height: 940 };
const ORDER = ["work", "agents", "mcp", "usage", "terminal"];

const order = (board: Board | null) =>
  board?.tiles
    .filter((t) => t.x === 9)
    .sort((a, b) => a.y - b.y)
    .map((t) => t.id);
const height = (board: Board, id: string) => board.tiles.find((t) => t.id === id)?.h;
const draw = (folded: readonly string[]) => (board: Board) => foldBoard(board, folded);

/** Where a tile's side is drawn, in px. */
function edge(board: Board, folded: readonly string[], id: string, end: boolean): number {
  const drawn = draw(folded)(board);
  const found = drawn.board.tiles.find((t) => t.id === id);
  const line = (found?.y ?? 0) + (end ? (found?.h ?? 0) : 0);
  return gridLines(BOX.height, 12, drawn.rows)[line] ?? 0;
}

describe("a full column with folded tiles (decision 354)", () => {
  it("resizes past the rows the folded tiles had, and keeps the order", () => {
    const sizer = resizer(BOARD, draw(FOLDED), FOLDED);
    for (const [id, side] of [
      ["work", "s"],
      ["agents", "s"],
      ["mcp", "s"],
      ["usage", "n"],
    ] as const) {
      const places = new Set<number>();
      for (let y = 0; y <= BOX.height; y += 10) {
        const next = sizer.resize(id, side, { x: 0, y }, BOX);
        expect(boardProblem(next)).toBeNull();
        expect(order(next)).toEqual(ORDER);
        places.add(edge(next, FOLDED, "work", true));
      }
      expect(places.size).toBeGreaterThanOrEqual(6);
      // From the changes at their smallest to the usage at its smallest.
      expect(Math.min(...places)).toBeLessThan(300);
      expect(Math.max(...places)).toBeGreaterThan(650);
    }
  });

  it("gives a folded tile the rows it needs when it opens, and only for as long", () => {
    const sized = resizer(BOARD, draw(FOLDED), FOLDED).resize("work", "s", { x: 0, y: 900 }, BOX);
    expect(height(sized, "mcp")).toBe(1);
    expect(withRoom(sized, FOLDED)).toBe(sized);
    const opened = withRoom(sized, ["agents", "terminal"]);
    expect(height(opened, "mcp")).toBe(2);
    expect(order(opened)).toEqual(ORDER);
    expect(boardProblem(opened)).toBeNull();
    const all = withRoom(sized, []);
    for (const id of ["agents", "mcp", "terminal"]) expect(height(all, id)).toBe(2);
    expect(height(all, "work")).toBeGreaterThanOrEqual(3);
  });

  it("does not make an open tile lower than its modules need", () => {
    const agents = { x: 9, y: 1, w: 3, h: 6 };
    expect(reshapeTile(BOARD, "agents", agents, FOLDED)).toBeNull();
  });

  it("joins a folded tile that is as low as its bar", () => {
    const sized = resizer(BOARD, draw(FOLDED), FOLDED).resize("work", "s", { x: 0, y: 900 }, BOX);
    expect(combine(sized, "usage", "mcp")?.tiles.find((t) => t.id === "mcp")?.modules).toHaveLength(
      2,
    );
  });

  it("drags a tile over or under the one the pointer is on, every size kept", () => {
    for (const folded of [FOLDED, []]) {
      const drawn = draw(folded)(BOARD);
      for (const id of ORDER) {
        const rest = ORDER.filter((x) => x !== id);
        for (const other of rest) {
          const top = edge(BOARD, folded, other, false);
          const bottom = edge(BOARD, folded, other, true);
          const drop = (y: number) => {
            const found = columnDrop(BOARD, drawn, id, { x: 1500, y }, BOX);
            expect(found?.between).toBe(true);
            return found?.board ?? null;
          };
          const at = rest.indexOf(other);
          const over = drop(top + 5);
          const under = drop(bottom - 5);
          expect(order(over)).toEqual([...rest.slice(0, at), id, ...rest.slice(at)]);
          expect(order(under)).toEqual([...rest.slice(0, at + 1), id, ...rest.slice(at + 1)]);
          for (const t of BOARD.tiles) if (under) expect(height(under, t.id)).toBe(t.h);
        }
        // Over its own place nothing changes.
        const own = (edge(BOARD, folded, id, false) + edge(BOARD, folded, id, true)) / 2;
        expect(columnDrop(BOARD, drawn, id, { x: 1500, y: own }, BOX)?.board).toBe(BOARD);
      }
    }
  });

  it("leaves the middle of a folded tile's bar for joining it", () => {
    const y = (edge(BOARD, FOLDED, "mcp", false) + edge(BOARD, FOLDED, "mcp", true)) / 2;
    const drop = columnDrop(BOARD, draw(FOLDED)(BOARD), "work", { x: 1500, y }, BOX);
    expect(drop?.between).toBe(false);
  });

  it("leaves the board's sides, other columns and a tile alone in its column to the other rules", () => {
    const drawn = draw([])(BOARD);
    expect(columnDrop(BOARD, drawn, "work", { x: 1715, y: 600 }, BOX)).toBeNull();
    expect(columnDrop(BOARD, drawn, "work", { x: 600, y: 400 }, BOX)).toBeNull();
    expect(columnDrop(BOARD, drawn, "chat", { x: 600, y: 400 }, BOX)).toBeNull();
  });
});
