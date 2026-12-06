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

/**
 * The snap zone under a pointer (decision 195): a strip along the board's left and right edges,
 * half a column wide (24 to 64 px). Its top and bottom quarters are the corners; the half between
 * them is the full-height side. Null away from those edges.
 */
export function zoneAt(point: Point, rect: Box): SnapZone | null {
  const reach = Math.max(24, Math.min(64, rect.width / BOARD_COLUMNS / 2));
  const fromLeft = point.x - rect.left;
  const side = fromLeft < reach ? "left" : fromLeft > rect.width - reach ? "right" : null;
  if (!side) return null;
  const down = (point.y - rect.top) / rect.height;
  if (down < 0.25) return `top-${side}`;
  if (down > 0.75) return `bottom-${side}`;
  return side;
}
