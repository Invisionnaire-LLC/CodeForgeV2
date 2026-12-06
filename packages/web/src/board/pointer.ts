import { BOARD_COLUMNS, BOARD_ROWS } from "@codeforge/contracts";
import type { SnapZone } from "./grid.ts";

interface Point {
  x: number;
  y: number;
}
interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The grid cell under a pointer, clamped to the board (decision 182). */
export function cellAt(point: Point, rect: Box): Point {
  const clamp = (value: number, cells: number) => Math.max(0, Math.min(cells - 1, value));
  return {
    x: clamp(Math.floor(((point.x - rect.left) / rect.width) * BOARD_COLUMNS), BOARD_COLUMNS),
    y: clamp(Math.floor(((point.y - rect.top) / rect.height) * BOARD_ROWS), BOARD_ROWS),
  };
}

/** How far inside the top edge the top zone reaches: tile headers, where a drop joins tabs, start just below. */
const TOP_REACH_PX = 12;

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
