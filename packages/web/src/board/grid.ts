import {
  BOARD_COLUMNS,
  BOARD_ROWS,
  type Board,
  type BoardTile,
  boardProblem,
  MODULE_SPECS,
  type ModuleKind,
  tileMinimum,
} from "@codeforge/contracts";
import { DEFAULT_BOARD } from "./layouts.ts";

/**
 * Board edits as pure functions (decision 182). Each returns the new board, or null when the change
 * breaks a board rule; every result is checked with the same rules the server applies.
 */

interface Cell {
  x: number;
  y: number;
}
interface Size {
  w: number;
  h: number;
}
type Rect = Cell & Size;

const checked = (board: Board): Board | null => (boardProblem(board) ? null : board);

/** The board to show: the saved one, or the default when none is saved or it is unusable here. */
export function boardOf(saved: Board | null | undefined): Board {
  return saved && !boardProblem(saved) ? saved : DEFAULT_BOARD;
}

export function newId(prefix: "t" | "m"): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Inside the grid and clear of every tile except `ignore`. */
export function fits(board: Board, rect: Rect, ignore?: string): boolean {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > BOARD_COLUMNS) return false;
  if (rect.y + rect.h > BOARD_ROWS) return false;
  return board.tiles.every((tile) => tile.id === ignore || !overlaps(tile, rect));
}

/** The first spot of this size, scanning rows top to bottom and each row left to right. */
export function firstFree(board: Board, size: Size): Cell | null {
  for (let y = 0; y + size.h <= BOARD_ROWS; y++) {
    for (let x = 0; x + size.w <= BOARD_COLUMNS; x++) {
      if (fits(board, { x, y, ...size })) return { x, y };
    }
  }
  return null;
}

const replaceTile = (board: Board, id: string, next: BoardTile | null): Board => ({
  ...board,
  tiles: next
    ? board.tiles.map((tile) => (tile.id === id ? next : tile))
    : board.tiles.filter((tile) => tile.id !== id),
});

const tileById = (board: Board, id: string) => board.tiles.find((tile) => tile.id === id);
const tileWithModule = (board: Board, moduleId: string) =>
  board.tiles.find((tile) => tile.modules.some((m) => m.id === moduleId));
const holdsChat = (tile: BoardTile) => tile.modules.some((m) => m.kind === "chat");

export function moveTile(board: Board, tileId: string, to: Cell): Board | null {
  const tile = tileById(board, tileId);
  if (!tile || !fits(board, { ...tile, ...to }, tileId)) return null;
  return checked(replaceTile(board, tileId, { ...tile, ...to }));
}

/** Clamped to the tile's minimum and the board's edge; null if it would cover another tile. */
export function resizeTile(board: Board, tileId: string, size: Size): Board | null {
  const tile = tileById(board, tileId);
  if (!tile) return null;
  const min = tileMinimum(tile);
  const w = Math.min(Math.max(size.w, min.w), BOARD_COLUMNS - tile.x);
  const h = Math.min(Math.max(size.h, min.h), BOARD_ROWS - tile.y);
  if (!fits(board, { x: tile.x, y: tile.y, w, h }, tileId)) return null;
  return checked(replaceTile(board, tileId, { ...tile, w, h }));
}

/**
 * At its default size in the first free spot, else at its smallest; on a full board, as the last
 * tab of the largest tile that is not the chat.
 */
export function addModule(
  board: Board,
  kind: ModuleKind,
  ids: { tile: string; module: string },
): Board | null {
  const spec = MODULE_SPECS[kind];
  const present = board.tiles.some((tile) => tile.modules.some((m) => m.kind === kind));
  if (present && !spec.repeatable) return null;
  const module = { id: ids.module, kind };
  for (const size of [spec.size, spec.min]) {
    const at = firstFree(board, size);
    if (at) {
      const tile: BoardTile = { id: ids.tile, ...at, ...size, modules: [module], active: 0 };
      return checked({ ...board, tiles: [...board.tiles, tile] });
    }
  }
  const host = board.tiles
    .filter((tile) => !holdsChat(tile))
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!host) return null;
  const modules = [...host.modules, module];
  const grown = growToMinimum(board, { ...host, modules, active: modules.length - 1 });
  return grown ? checked(replaceTile(board, host.id, grown)) : null;
}

/** A tile grown in place to fit its modules' minimum, or null when there is no room. */
function growToMinimum(board: Board, tile: BoardTile): BoardTile | null {
  const min = tileMinimum(tile);
  const next = { ...tile, w: Math.max(tile.w, min.w), h: Math.max(tile.h, min.h) };
  return fits(board, next, tile.id) ? next : null;
}

export function removeModule(board: Board, moduleId: string): Board | null {
  const tile = tileWithModule(board, moduleId);
  if (!tile || holdsChat(tile)) return null;
  const modules = tile.modules.filter((m) => m.id !== moduleId);
  if (modules.length === 0) return checked(replaceTile(board, tile.id, null));
  const active = Math.min(tile.active, modules.length - 1);
  return checked(replaceTile(board, tile.id, { ...tile, modules, active }));
}

/** The modules of one tile become tabs of another, which grows if they need more room. */
export function combine(board: Board, tileId: string, intoTileId: string): Board | null {
  const from = tileById(board, tileId);
  const into = tileById(board, intoTileId);
  if (!from || !into || from === into || holdsChat(from) || holdsChat(into)) return null;
  const without = replaceTile(board, from.id, null);
  const grown = growToMinimum(without, { ...into, modules: [...into.modules, ...from.modules] });
  return grown ? checked(replaceTile(without, into.id, grown)) : null;
}

/**
 * One tab becomes a tile of its own at `to`: its default size, shrunk toward its minimum until it
 * fits there.
 */
export function splitOut(
  board: Board,
  moduleId: string,
  to: Cell,
  ids: { tile: string },
): Board | null {
  const tile = tileWithModule(board, moduleId);
  const module = tile?.modules.find((m) => m.id === moduleId);
  if (!tile || !module || tile.modules.length < 2) return null;
  const modules = tile.modules.filter((m) => m.id !== moduleId);
  const rest = replaceTile(board, tile.id, {
    ...tile,
    modules,
    active: Math.min(tile.active, modules.length - 1),
  });
  const spec = MODULE_SPECS[module.kind as ModuleKind];
  if (!spec) return null;
  let best: BoardTile | null = null;
  for (let w = spec.size.w; w >= spec.min.w; w--) {
    for (let h = spec.size.h; h >= spec.min.h; h--) {
      const candidate = { id: ids.tile, ...to, w, h, modules: [module], active: 0 };
      if (fits(rest, candidate) && (!best || w * h > best.w * best.h)) best = candidate;
    }
  }
  return best ? checked({ ...rest, tiles: [...rest.tiles, best] }) : null;
}

export function setActive(board: Board, tileId: string, index: number): Board {
  const tile = tileById(board, tileId);
  if (!tile) return board;
  const active = Math.max(0, Math.min(index, tile.modules.length - 1));
  return replaceTile(board, tileId, { ...tile, active });
}

/** Top to bottom, then left to right: the order tiles stack in on a narrow screen. */
export function readingOrder(board: Board): BoardTile[] {
  return [...board.tiles].sort((a, b) => a.y - b.y || a.x - b.x);
}
