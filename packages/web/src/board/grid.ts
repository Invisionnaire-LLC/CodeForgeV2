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
 * tab of the largest tile that is not the chat or the projects list.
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
    .filter((tile) => !holdsChat(tile) && !tile.modules.some((m) => m.kind === "projects"))
    .sort((a, b) => b.w * b.h - a.w * a.h)[0];
  if (!host) return null;
  const modules = [...host.modules, module];
  const grown = growToMinimum(board, { ...host, modules, active: modules.length - 1 });
  return grown ? checked(replaceTile(board, host.id, grown)) : null;
}

/**
 * A new tile covering `cell`, for a module added where the user pointed (decision 189): its
 * default size if that fits there, else the largest size down to its minimum, preferring the tile
 * that starts at the cell. Null when the module is already on the board or nothing fits.
 */
export function addModuleAt(
  board: Board,
  kind: ModuleKind,
  cell: Cell,
  ids: { tile: string; module: string },
): Board | null {
  const spec = MODULE_SPECS[kind];
  const present = board.tiles.some((tile) => tile.modules.some((m) => m.kind === kind));
  if (present && !spec.repeatable) return null;
  let best: Rect | null = null;
  for (let w = spec.size.w; w >= spec.min.w; w--) {
    for (let h = spec.size.h; h >= spec.min.h; h--) {
      if (best && w * h <= best.w * best.h) continue;
      // Start at the cell, then slide left and up so the tile still covers it.
      search: for (let y = cell.y; y > cell.y - h; y--) {
        for (let x = cell.x; x > cell.x - w; x--) {
          if (fits(board, { x, y, w, h })) {
            best = { x, y, w, h };
            break search;
          }
        }
      }
    }
  }
  if (!best) return null;
  const tile: BoardTile = { id: ids.tile, ...best, modules: [{ id: ids.module, kind }], active: 0 };
  return checked({ ...board, tiles: [...board.tiles, tile] });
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
 * The one tile a drop at `rect` lands on, when the dragged tile can trade places with it; null
 * when the drop covers no tile, several, or one the swap would leave too small (decision 188).
 */
export function swapTarget(board: Board, tileId: string, rect: Rect): string | null {
  const others = board.tiles.filter((tile) => tile.id !== tileId && overlaps(tile, rect));
  const other = others.length === 1 ? others[0] : undefined;
  return other && swapTiles(board, tileId, other.id) ? other.id : null;
}

/** Two tiles trade places: each takes the other's spot and size. */
export function swapTiles(board: Board, tileId: string, otherId: string): Board | null {
  const tile = tileById(board, tileId);
  const other = tileById(board, otherId);
  if (!tile || !other || tile === other) return null;
  const spot = (t: BoardTile) => ({ x: t.x, y: t.y, w: t.w, h: t.h });
  const swapped = replaceTile(replaceTile(board, tile.id, { ...tile, ...spot(other) }), other.id, {
    ...other,
    ...spot(tile),
  });
  return checked(swapped);
}

/**
 * The tile moved along its row or column past its neighbours, which shift back into the space it
 * left (decision 193): how a full-height column crosses a board with no free cells. Null when the
 * move is not along one axis, or a tile in the way reaches outside the strip being crossed.
 */
export function slideTile(board: Board, tileId: string, to: Cell): Board | null {
  const tile = tileById(board, tileId);
  if (!tile || to.x < 0 || to.y < 0) return null;
  if (to.x + tile.w > BOARD_COLUMNS || to.y + tile.h > BOARD_ROWS) return null;
  const dx = to.x - tile.x;
  const dy = to.y - tile.y;
  if ((dx === 0) === (dy === 0)) return null;
  // The cells the tile passes over: from its leading edge to where that edge ends up.
  const passed: Rect =
    dx !== 0
      ? { x: dx > 0 ? tile.x + tile.w : to.x, y: tile.y, w: Math.abs(dx), h: tile.h }
      : { x: tile.x, y: dy > 0 ? tile.y + tile.h : to.y, w: tile.w, h: Math.abs(dy) };
  const inside = (other: BoardTile) =>
    other.x >= passed.x &&
    other.y >= passed.y &&
    other.x + other.w <= passed.x + passed.w &&
    other.y + other.h <= passed.y + passed.h;
  const tiles: BoardTile[] = [];
  for (const other of board.tiles) {
    if (other.id === tileId) tiles.push({ ...tile, ...to });
    else if (!overlaps(other, passed)) tiles.push(other);
    else if (!inside(other)) return null;
    else if (dx !== 0) tiles.push({ ...other, x: other.x - Math.sign(dx) * tile.w });
    else tiles.push({ ...other, y: other.y - Math.sign(dy) * tile.h });
  }
  return checked({ ...board, tiles });
}

/**
 * Where a drag toward `toward` slides the tile: along the axis the drag mostly follows, the cell
 * on that side nearest to it that `slideTile` accepts. Null when there is none.
 */
export function slideTarget(board: Board, tileId: string, toward: Cell): Cell | null {
  const tile = tileById(board, tileId);
  if (!tile) return null;
  const dx = toward.x - tile.x;
  const dy = toward.y - tile.y;
  if (dx === 0 && dy === 0) return null;
  const across = Math.abs(dx) >= Math.abs(dy);
  const step = Math.sign(across ? dx : dy);
  const aim = across ? toward.x : toward.y;
  const last = across ? BOARD_COLUMNS - tile.w : BOARD_ROWS - tile.h;
  let best: Cell | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let at = (across ? tile.x : tile.y) + step; at >= 0 && at <= last; at += step) {
    const cell = across ? { x: at, y: tile.y } : { x: tile.x, y: at };
    const distance = Math.abs(at - aim);
    if (distance < bestDistance && slideTile(board, tileId, cell)) {
      best = cell;
      bestDistance = distance;
    }
  }
  return best;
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
