import { BOARD_COLUMNS, BOARD_ROWS } from "@codeforge/contracts";

/** The grid cell under a pointer, clamped to the board (decision 182). */
export function cellAt(
  point: { x: number; y: number },
  rect: { left: number; top: number; width: number; height: number },
): { x: number; y: number } {
  const clamp = (value: number, cells: number) => Math.max(0, Math.min(cells - 1, value));
  return {
    x: clamp(Math.floor(((point.x - rect.left) / rect.width) * BOARD_COLUMNS), BOARD_COLUMNS),
    y: clamp(Math.floor(((point.y - rect.top) / rect.height) * BOARD_ROWS), BOARD_ROWS),
  };
}
