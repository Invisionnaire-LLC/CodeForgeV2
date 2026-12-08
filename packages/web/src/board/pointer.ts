import { BOARD_COLUMNS, BOARD_ROWS, type ModuleKind } from "@codeforge/contracts";
import type { SnapZone, SplitSide } from "./grid.ts";

interface Point {
  x: number;
  y: number;
}
/** Starts dragging a new module from the Add bar onto the board (decision 228). */
export type StartAdding = (
  kind: ModuleKind,
  pointer: { pointerId: number; clientX: number; clientY: number },
) => void;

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

/** How far a pointer moves before a press on a tab, handle or Add-bar module becomes a drag. */
export const DRAG_SLOP_PX = 4;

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
