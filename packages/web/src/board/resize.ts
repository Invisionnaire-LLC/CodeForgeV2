import { BOARD_COLUMNS, BOARD_ROWS, type Board, type BoardTile } from "@codeforge/contracts";
import type { Folded } from "./folds.ts";
import { type ResizeHandle, reshapeTile } from "./grid.ts";
import { gridLines } from "./pointer.ts";

/**
 * Resizing the board as it is drawn (decision 351). With a tile folded or a side hidden, the tiles
 * drawn are not where the saved board has them, so an edge on the screen has no edge of its own to
 * move there. Instead every single edge of the saved board is tried at every line, each result is
 * drawn, and the one that puts the edge held nearest the pointer wins. Folded tiles give up all
 * their rows but one, which is what they show (decision 354).
 */

type Side = "n" | "e" | "s" | "w";
type Axis = "columns" | "rows";

/** The board as this device draws it, from a saved one. */
type Draw = (board: Board) => Folded;

interface Outcome {
  board: Board;
  drawn: Folded;
  /** The tile whose edge was moved, and which edge. */
  tileId: string;
  side: Side;
  /** How far the drawn tiles, then the saved ones, are from where they were, in cells. */
  change: readonly [number, number];
  /** It leaves cells empty that had a tile. */
  opens: boolean;
}

export interface Resizer {
  /**
   * The board with the side or corner held as near the pointer as the rules allow, or the same
   * board when it is best where it is. `to` is from the board's top-left corner, in px.
   */
  resize(
    tileId: string,
    handle: ResizeHandle,
    to: { x: number; y: number },
    size: { width: number; height: number },
  ): Board;
  /** Whether that side can move at all. */
  moves(tileId: string, side: Side): boolean;
}

const axisOf = (side: Side): Axis => (side === "e" || side === "w" ? "columns" : "rows");

/** The grid line a tile's side lies on. */
function lineOf(tile: BoardTile, side: Side): number {
  if (side === "n") return tile.y;
  if (side === "s") return tile.y + tile.h;
  return side === "w" ? tile.x : tile.x + tile.w;
}

/** The tile's box with one side on another line; null when nothing would be left of it. */
function withSide(tile: BoardTile, side: Side, line: number) {
  const { x, y, w, h } = tile;
  const box = {
    n: { x, y: line, w, h: y + h - line },
    s: { x, y, w, h: line - y },
    w: { x: line, y, w: x + w - line, h },
    e: { x, y, w: line - x, h },
  }[side];
  return box.w > 0 && box.h > 0 ? box : null;
}

/** How many cells tiles moved or changed size by; null when the boards hold different tiles. */
function distance(a: Board, b: Board): number | null {
  if (a.tiles.length !== b.tiles.length) return null;
  let sum = 0;
  for (const tile of a.tiles) {
    const other = b.tiles.find((t) => t.id === tile.id);
    if (!other) return null;
    for (const side of ["n", "e", "s", "w"] as const) {
      sum += Math.abs(lineOf(tile, side) - lineOf(other, side));
    }
  }
  return sum;
}

const covered = (board: Board) => board.tiles.reduce((sum, tile) => sum + tile.w * tile.h, 0);

/** Works out each board's outcomes once, so keep one resizer for as long as the board is drawn. */
export function resizer(board: Board, draw: Draw, folded: readonly string[] = []): Resizer {
  const known: Record<Axis, Map<Board, Outcome[]>> = { columns: new Map(), rows: new Map() };

  const outcomes = (from: Board, axis: Axis): Outcome[] => {
    const cached = known[axis].get(from);
    if (cached) return cached;
    const before = draw(from).board;
    const found: Outcome[] = [];
    const lines = axis === "columns" ? BOARD_COLUMNS : BOARD_ROWS;
    for (const tile of from.tiles) {
      for (const side of axis === "columns" ? (["e", "w"] as const) : (["n", "s"] as const)) {
        for (let line = 0; line <= lines; line++) {
          if (line === lineOf(tile, side)) continue;
          const box = withSide(tile, side, line);
          const next = box && reshapeTile(from, tile.id, box, folded);
          if (!next) continue;
          const drawn = draw(next);
          // A tile that changed sides would appear or go while a side is hidden.
          const seen = distance(before, drawn.board);
          if (seen === null) continue;
          const change = [seen, distance(from, next) ?? 0] as const;
          const opens = covered(drawn.board) < covered(before);
          found.push({ board: next, drawn, tileId: tile.id, side, change, opens });
        }
      }
    }
    known[axis].set(from, found);
    return found;
  };

  /**
   * The outcomes a side may use. Another tile's edge stands in for it only to move a border: one
   * that leaves a hole behind is for a drag of that edge itself.
   */
  const usable = (from: Board, tileId: string, side: Side) =>
    outcomes(from, axisOf(side)).filter(
      (outcome) => !outcome.opens || (outcome.tileId === tileId && outcome.side === side),
    );

  const nearest = (from: Board, tileId: string, side: Side, to: number, size: number): Board => {
    const axis = axisOf(side);
    const away = (drawn: Folded) => {
      const tile = drawn.board.tiles.find((t) => t.id === tileId);
      if (!tile) return Number.POSITIVE_INFINITY;
      const lines =
        axis === "columns"
          ? gridLines(size, BOARD_COLUMNS)
          : gridLines(size, BOARD_ROWS, drawn.rows);
      return Math.round(Math.abs((lines[lineOf(tile, side)] ?? 0) - to));
    };
    const still = away(draw(from));
    let best: { board: Board; rank: readonly number[] } | null = null;
    for (const outcome of usable(from, tileId, side)) {
      const off = away(outcome.drawn);
      if (off >= still) continue;
      // Of those as near, the tile's own edge first, then the one that moves the least.
      const own = outcome.tileId === tileId && outcome.side === side;
      const rank = [off, own ? 0 : 1, ...outcome.change];
      const against = best?.rank;
      const differs = against ? rank.findIndex((value, i) => value !== against[i]) : 0;
      if (!against || (differs >= 0 && (rank[differs] ?? 0) < (against[differs] ?? 0))) {
        best = { board: outcome.board, rank };
      }
    }
    return best?.board ?? from;
  };

  return {
    resize(tileId, handle, to, size) {
      let next = board;
      for (const side of ["e", "w"] as const) {
        if (handle.includes(side)) next = nearest(next, tileId, side, to.x, size.width);
      }
      for (const side of ["n", "s"] as const) {
        if (handle.includes(side)) next = nearest(next, tileId, side, to.y, size.height);
      }
      return next;
    },
    moves(tileId, side) {
      const line = (b: Board) => {
        const tile = b.tiles.find((t) => t.id === tileId);
        return tile && lineOf(tile, side);
      };
      const now = line(draw(board).board);
      return usable(board, tileId, side).some((outcome) => line(outcome.drawn.board) !== now);
    },
  };
}
