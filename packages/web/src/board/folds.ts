import { BOARD_COLUMNS, BOARD_ROWS, type Board, type BoardTile } from "@codeforge/contracts";
import { create } from "zustand";

const KEY = "codeforge.foldedTiles";

function load(): string[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

interface FoldsState {
  /** The tiles this device shows as their title bar only (decision 244). */
  folded: readonly string[];
  toggle(tileId: string): void;
  open(tileId: string): void;
}

export const useFolds = create<FoldsState>((set, get) => {
  const put = (folded: string[]) => {
    localStorage.setItem(KEY, JSON.stringify(folded));
    set({ folded });
  };
  const without = (tileId: string) => get().folded.filter((id) => id !== tileId);
  return {
    folded: load(),
    toggle: (tileId) =>
      put(get().folded.includes(tileId) ? without(tileId) : [...get().folded, tileId]),
    open(tileId) {
      if (get().folded.includes(tileId)) put(without(tileId));
    },
  };
});

/** Every tile folds but the chat's: the thread page is never without its chat. */
export const foldable = (tile: BoardTile) => !tile.modules.some((m) => m.kind === "chat");

export interface Folded {
  /** The board as drawn: a folded tile is one row high, and its neighbours have the rest. */
  board: Board;
  /** The rows drawn at a title bar's height, top to bottom. */
  rows: readonly boolean[];
}

const NO_ROWS: readonly boolean[] = new Array(BOARD_ROWS).fill(false);

/**
 * The board as shown with some tiles folded to their title bars (decision 244). Like a hidden
 * side (`showBoard`), this is how one device draws the board; the saved board never changes.
 *
 * A folded tile keeps one row and gives up the others, and only heights change: the tiles below
 * grow up into the rows given up, a bar with such rows over it rises to the tile above, and a
 * bar under a tile drops to the bottom of its rows so that tile can grow down. No tile changes
 * its columns or passes another, so the order on the board stays. Cells that were empty stay
 * empty, and rows nobody can take stay open.
 */
export function foldBoard(board: Board, folded: readonly string[]): Folded {
  const tiles = board.tiles.map((tile) => ({ ...tile }));
  const bars = tiles.filter((tile) => folded.includes(tile.id) && foldable(tile));
  if (bars.length === 0) return { board, rows: NO_ROWS };
  const rest = tiles.filter((tile) => !bars.includes(tile));

  /** The cells folded tiles gave up and nobody has taken. */
  const open: boolean[] = new Array(BOARD_COLUMNS * BOARD_ROWS).fill(false);
  const mark = (tile: BoardTile, y: number, value: boolean) => {
    for (let x = tile.x; x < tile.x + tile.w; x++) open[y * BOARD_COLUMNS + x] = value;
  };
  /** The row is on the board and open all along the tile's width. */
  const free = (tile: BoardTile, y: number) => {
    if (y < 0 || y >= BOARD_ROWS) return false;
    for (let x = tile.x; x < tile.x + tile.w; x++) if (!open[y * BOARD_COLUMNS + x]) return false;
    return true;
  };
  for (const bar of bars) {
    for (let y = bar.y + 1; y < bar.y + bar.h; y++) mark(bar, y, true);
    bar.h = 1;
  }

  // Upward first: bars rise, and the tiles below them grow up.
  for (let moved = true; moved; ) {
    moved = false;
    for (const bar of [...bars].sort((a, b) => a.y - b.y)) {
      while (free(bar, bar.y - 1)) {
        mark(bar, bar.y - 1, false);
        mark(bar, bar.y, true);
        bar.y -= 1;
        moved = true;
      }
    }
    for (const tile of rest) {
      while (free(tile, tile.y - 1)) {
        mark(tile, tile.y - 1, false);
        tile.y -= 1;
        tile.h += 1;
        moved = true;
      }
    }
  }

  // Rows still open have nothing below to take them. A bar with a tile somewhere over it drops,
  // and that tile grows down; bars with only bars over them stay at the top.
  const under = (bar: BoardTile) =>
    rest.some(
      (tile) => tile.y + tile.h <= bar.y && tile.x < bar.x + bar.w && bar.x < tile.x + tile.w,
    );
  for (let moved = true; moved; ) {
    moved = false;
    for (const bar of [...bars].sort((a, b) => b.y - a.y)) {
      while (free(bar, bar.y + 1) && under(bar)) {
        mark(bar, bar.y + 1, false);
        mark(bar, bar.y, true);
        bar.y += 1;
        moved = true;
      }
    }
    for (const tile of rest) {
      while (free(tile, tile.y + tile.h)) {
        mark(tile, tile.y + tile.h, false);
        tile.h += 1;
        moved = true;
      }
    }
  }

  // A bar's row is drawn at a title bar's height, unless that would leave an open tile in the
  // same row no taller than a bar itself.
  const rows: boolean[] = new Array(BOARD_ROWS).fill(false);
  for (const bar of bars) rows[bar.y] = true;
  for (const tile of rest) {
    let squeezed = true;
    for (let y = tile.y; y < tile.y + tile.h; y++) squeezed &&= rows[y] === true;
    if (squeezed) for (let y = tile.y; y < tile.y + tile.h; y++) rows[y] = false;
  }
  return { board: { ...board, tiles }, rows };
}

/**
 * The board with the sizes it is drawn at, for edits to start from (decision 354): a folded tile
 * has its bar's row, and its neighbours own the rows they were only shown with, so they keep them
 * when they move. Rows under a bar that nobody took stay the bar's.
 */
export function asDrawn(board: Board, folded: readonly string[]): Board {
  const drawn = foldBoard(board, folded).board;
  if (drawn === board) return board;
  const tiles = drawn.tiles.map((tile) => ({ ...tile }));
  for (const tile of tiles) {
    if (!folded.includes(tile.id) || !foldable(tile)) continue;
    const had = board.tiles.find((t) => t.id === tile.id)?.h ?? 1;
    const free = (y: number) =>
      y < BOARD_ROWS &&
      tiles.every(
        (t) => y < t.y || y >= t.y + t.h || t.x >= tile.x + tile.w || tile.x >= t.x + t.w,
      );
    while (tile.h < had && free(tile.y + tile.h)) tile.h += 1;
  }
  return { ...board, tiles };
}
