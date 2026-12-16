import { BOARD_ROWS, type Board } from "@codeforge/contracts";
import { fits, reorderTile } from "./grid.ts";
import { type Box, cellAt, gridLines, nearSide, type Point } from "./pointer.ts";

/** How near a tile's top or bottom a drop is always over or under it, never a tab of it. */
const BETWEEN_PX = 11;

interface ColumnDrop {
  board: Board;
  /** The pointer is at the top or bottom of the tile it is on: between tiles, not on a header. */
  between: boolean;
}

/**
 * Dragging a tile up and down its own column (decision 354). The column's top and bottom are its
 * first and last places, not a dock. Null when the pointer is not over that column, or the column
 * holds nothing else: the other rules for a drop decide then.
 */
export function columnDrop(
  board: Board,
  drawn: { board: Board; rows: readonly boolean[] },
  tileId: string,
  point: Point,
  box: Box,
): ColumnDrop | null {
  // Right at the board's left or right edge the tile docks there instead.
  if (nearSide(point, box)) return null;
  const tile = drawn.board.tiles.find((t) => t.id === tileId);
  if (!tile) return null;
  const column = drawn.board.tiles.filter((t) => t.x === tile.x && t.w === tile.w);
  const at = cellAt(point, box, drawn.rows);
  const under = column.find(
    (t) => at.x >= t.x && at.x < t.x + t.w && at.y >= t.y && at.y < t.y + t.h,
  );
  if (!under || column.length < 2) return null;
  if (under === tile) {
    // Over its own place it stays, unless there are empty cells beside it to move into.
    const free = [tile.y - 1, tile.y + 1].some((y) => fits(drawn.board, { ...tile, y }, tileId));
    return free ? null : { board, between: true };
  }
  const lines = gridLines(box.height, BOARD_ROWS, drawn.rows);
  const down = point.y - box.top - (lines[under.y] ?? 0);
  const up = (lines[under.y + under.h] ?? 0) - (point.y - box.top);
  const next = reorderTile(board, tileId, under.id, down < up ? "over" : "under");
  return next && { board: next, between: Math.min(down, up) < BETWEEN_PX };
}
