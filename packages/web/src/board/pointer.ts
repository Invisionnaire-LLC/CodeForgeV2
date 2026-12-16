import { BOARD_COLUMNS, BOARD_ROWS, type BoardKind } from "@codeforge/contracts";
import type { Seam, SnapZone, SplitSide } from "./grid.ts";

export interface Point {
  x: number;
  y: number;
}
/** Starts dragging a new module from the Add bar onto the board (decision 228). */
export type StartAdding = (
  kind: BoardKind,
  pointer: { pointerId: number; clientX: number; clientY: number },
) => void;

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The board's padding and the gap between its tracks, as `.board` in styles.css has them. */
export const BOARD_GAP_PX = 6;
/** A folded tile's row, as `--board-bar` in styles.css has it. */
const BAR_PX = 34;

/**
 * Where the grid's lines are, from the start of the board: line k runs down the middle of the gap
 * before track k, and the last one after the last track. `bars` marks the rows drawn at a title
 * bar's height (decision 244); the others share the rest.
 */
export function gridLines(size: number, cells: number, bars: readonly boolean[] = []): number[] {
  const fixed = bars.filter(Boolean).length;
  const rest = size - BOARD_GAP_PX * (cells + 1) - fixed * BAR_PX;
  const share = fixed < cells ? Math.max(0, rest / (cells - fixed)) : 0;
  const lines = [BOARD_GAP_PX / 2];
  for (let track = 0; track < cells; track++) {
    lines.push((lines[track] ?? 0) + (bars[track] ? BAR_PX : share) + BOARD_GAP_PX);
  }
  return lines;
}

/** The grid cell under a pointer, clamped to the board (decision 182). */
export function cellAt(point: Point, rect: Box, bars: readonly boolean[] = []): Point {
  const track = (offset: number, lines: readonly number[]) => {
    const next = lines.findIndex((line) => line > offset);
    return next < 0 ? lines.length - 2 : Math.max(0, next - 1);
  };
  return {
    x: track(point.x - rect.left, gridLines(rect.width, BOARD_COLUMNS)),
    y: track(point.y - rect.top, gridLines(rect.height, BOARD_ROWS, bars)),
  };
}

/** How far a pointer moves before a press on a tab, handle or Add-bar module becomes a drag. */
export const DRAG_SLOP_PX = 4;

/** How far inside the top edge the top zone reaches: tile headers, where a drop joins tabs, start just below. */
const TOP_REACH_PX = 12;

/** Right at a side of the board, where a tile docks even from its own column (decision 354). */
export function nearSide(point: Point, rect: Box): boolean {
  const x = point.x - rect.left;
  return Math.min(x, rect.width - x) < TOP_REACH_PX;
}

/**
 * The snap zone under a pointer (decisions 195, 196). A strip along the board's left and right
 * edges, half a column wide (24 to 64 px): its top and bottom quarters are the corners and the
 * half between them is the full-height side. Between those strips, the top edge (12 px, and
 * anything above the board) and the bottom edge (half a row, 24 to 64 px). Null elsewhere.
 */
export function zoneAt(point: Point, rect: Box): SnapZone | null {
  const reach = (cell: number) => Math.max(24, Math.min(64, cell / 2));
  const across = reach(rect.width / BOARD_COLUMNS);
  const fromLeft = point.x - rect.left;
  const fromTop = point.y - rect.top;
  const side = fromLeft < across ? "left" : fromLeft > rect.width - across ? "right" : null;
  if (side) {
    const down = fromTop / rect.height;
    if (down < 0.25) return `top-${side}`;
    if (down > 0.75) return `bottom-${side}`;
    return side;
  }
  if (fromTop < TOP_REACH_PX) return "top";
  if (fromTop > rect.height - reach(rect.height / BOARD_ROWS)) return "bottom";
  return null;
}

/**
 * The border between rows or columns a pointer is on, for a drop in between the tiles there
 * (decision 250): the gap and a little way into the tiles on each side, a quarter of a track (8
 * to 16 px). Nearer a row line or a column line, whichever is closer. Null away from one and on
 * the board's own edges, which dock.
 */
export function seamAt(point: Point, rect: Box, bars: readonly boolean[] = []): Seam | null {
  const nearest = (offset: number, lines: readonly number[]) => {
    let best: { line: number; distance: number } | null = null;
    for (let line = 1; line < lines.length - 1; line++) {
      const at = lines[line] ?? 0;
      const distance = Math.abs(offset - at);
      // The track on the pointer's side of the line.
      const size = Math.abs((lines[offset < at ? line - 1 : line + 1] ?? at) - at) - BOARD_GAP_PX;
      const reach = BOARD_GAP_PX / 2 + Math.max(8, Math.min(16, size / 4));
      if (distance <= reach && (!best || distance < best.distance)) best = { line, distance };
    }
    return best;
  };
  const rows = nearest(point.y - rect.top, gridLines(rect.height, BOARD_ROWS, bars));
  const columns = nearest(point.x - rect.left, gridLines(rect.width, BOARD_COLUMNS));
  const cell = cellAt(point, rect, bars);
  if (rows && (!columns || rows.distance <= columns.distance)) {
    return { axis: "rows", line: rows.line, at: cell.x };
  }
  return columns ? { axis: "columns", line: columns.line, at: cell.y } : null;
}

/**
 * The side of a tile's box a pointer is nearest (decision 228), each distance measured against
 * the box's own width or height: a module dropped there takes that half of the tile.
 */
export function sideAt(point: Point, box: Box): SplitSide {
  const across = (point.x - box.left) / box.width;
  const down = (point.y - box.top) / box.height;
  const nearest = Math.min(across, 1 - across, down, 1 - down);
  if (nearest === across) return "left";
  if (nearest === 1 - across) return "right";
  return nearest === down ? "top" : "bottom";
}
