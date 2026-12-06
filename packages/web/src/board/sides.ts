import type { Board, BoardTile } from "@codeforge/contracts";
import { cellsOf, growInto } from "./grid.ts";

/**
 * The sides of the board a device can hide (decision 194): the tiles left of the chat, right of
 * it, and below it. Hiding is how the board is shown on one device; the saved board never changes.
 */
export const SIDES = ["left", "bottom", "right"] as const;
export type Side = (typeof SIDES)[number];

const holdsChat = (tile: BoardTile) => tile.modules.some((m) => m.kind === "chat");

/**
 * The side of the chat a tile is on: wholly left of it, wholly right of it, else wholly below
 * it. Null for the chat itself and for a tile above it, which belongs to no side and always shows.
 */
export function sideOf(board: Board, tileId: string): Side | null {
  const chat = board.tiles.find(holdsChat);
  const tile = board.tiles.find((t) => t.id === tileId);
  if (!chat || !tile || tile === chat) return null;
  if (tile.x + tile.w <= chat.x) return "left";
  if (tile.x >= chat.x + chat.w) return "right";
  if (tile.y >= chat.y + chat.h) return "bottom";
  return null;
}

/** The sides that hold at least one tile. */
export function sidesOf(board: Board): Record<Side, boolean> {
  const found: Record<Side, boolean> = { left: false, bottom: false, right: false };
  for (const tile of board.tiles) {
    const side = sideOf(board, tile.id);
    if (side) found[side] = true;
  }
  return found;
}

/**
 * The board as shown with some sides hidden: their tiles are gone and the tiles that stay grow
 * into the cells they covered, the chat first. Cells that were already empty stay empty.
 */
export function showBoard(board: Board, hidden: Readonly<Record<Side, boolean>>): Board {
  const gone = board.tiles.filter((tile) => {
    const side = sideOf(board, tile.id);
    return side !== null && hidden[side];
  });
  if (gone.length === 0) return board;
  const tiles = board.tiles.filter((tile) => !gone.includes(tile)).map((tile) => ({ ...tile }));
  growInto(tiles, cellsOf(gone));
  return { ...board, tiles };
}
