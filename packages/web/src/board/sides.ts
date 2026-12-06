import { BOARD_COLUMNS, BOARD_ROWS, type Board, type BoardTile } from "@codeforge/contracts";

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
  // The cells the hidden tiles covered, to be handed out.
  const open: boolean[] = new Array(BOARD_COLUMNS * BOARD_ROWS).fill(false);
  const each = (x: number, y: number, w: number, h: number, visit: (cell: number) => void) => {
    for (let row = y; row < y + h; row++) {
      for (let column = x; column < x + w; column++) visit(row * BOARD_COLUMNS + column);
    }
  };
  for (const tile of gone) {
    each(tile.x, tile.y, tile.w, tile.h, (cell) => {
      open[cell] = true;
    });
  }
  const claim = (x: number, y: number, w: number, h: number): boolean => {
    if (x < 0 || y < 0 || x + w > BOARD_COLUMNS || y + h > BOARD_ROWS) return false;
    let free = true;
    each(x, y, w, h, (cell) => {
      if (!open[cell]) free = false;
    });
    if (!free) return false;
    each(x, y, w, h, (cell) => {
      open[cell] = false;
    });
    return true;
  };

  const tiles = board.tiles.filter((tile) => !gone.includes(tile)).map((tile) => ({ ...tile }));
  // One row or column at a time, in turns, so neighbours share the space; the chat goes first.
  const turns = [...tiles].sort((a, b) => Number(holdsChat(b)) - Number(holdsChat(a)));
  let grew = true;
  while (grew) {
    grew = false;
    for (const tile of turns) {
      if (claim(tile.x - 1, tile.y, 1, tile.h)) {
        tile.x -= 1;
        tile.w += 1;
        grew = true;
      }
      if (claim(tile.x + tile.w, tile.y, 1, tile.h)) {
        tile.w += 1;
        grew = true;
      }
      if (claim(tile.x, tile.y - 1, tile.w, 1)) {
        tile.y -= 1;
        tile.h += 1;
        grew = true;
      }
      if (claim(tile.x, tile.y + tile.h, tile.w, 1)) {
        tile.h += 1;
        grew = true;
      }
    }
  }
  return { ...board, tiles };
}
