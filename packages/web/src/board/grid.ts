import {
  BOARD_COLUMNS,
  BOARD_ROWS,
  type Board,
  type BoardKind,
  type BoardTile,
  boardProblem as boardProblemWith,
  type CustomModuleView,
  type ModuleKind,
  type ModuleSpec,
  tileMinimum as tileMinimumWith,
} from "@codeforge/contracts";
import { customModules, specOf } from "./customModules.ts";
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

/** The board rules and minimums with the custom modules this client knows (decision 319). */
const boardProblem = (board: Board) => boardProblemWith(board, specOf);
const tileMinimum = (tile: Pick<BoardTile, "modules">) => tileMinimumWith(tile, specOf);
/** A kind's sizes; a kind this client does not know has the smallest. */
const UNKNOWN: ModuleSpec = { min: { w: 1, h: 1 }, size: { w: 1, h: 1 }, repeatable: false };
const specFor = (kind: string): ModuleSpec => specOf(kind) ?? UNKNOWN;

/**
 * The smallest a tile on the board may become: its modules' minimum, but a folded one needs only
 * its title bar's row, and one that is lower already, folded here or elsewhere, may stay so
 * (decision 354).
 */
const lowest = (tile: BoardTile, folded: readonly string[] = []): Size => {
  const min = tileMinimum(tile);
  return { w: min.w, h: folded.includes(tile.id) ? 1 : Math.min(min.h, tile.h) };
};

/** The edited board, or null when it breaks a rule or leaves a tile of `from` lower than it may be. */
function checked(from: Board, next: Board, folded: readonly string[] = []): Board | null {
  if (boardProblem(next)) return null;
  const roomy = next.tiles.every((tile) => {
    const was = tileById(from, tile.id);
    const min = tileMinimum(tile).h;
    return tile.h >= (folded.includes(tile.id) ? 1 : Math.min(min, was?.h ?? min));
  });
  return roomy ? next : null;
}

/** Modules that joined another: a saved one becomes that one (decision 252). */
const JOINED: Readonly<Record<string, ModuleKind>> = { context: "usage" };

/**
 * A board without the modules this client does not have: a newer client's, or one since removed,
 * as Git was when it joined Changes (decision 231). A module that joined another becomes it when
 * the board does not hold that one already. A tile left with none goes; the rest of the layout
 * stays as it was saved.
 */
function known(saved: Board): Board {
  const kinds = new Set(saved.tiles.flatMap((tile) => tile.modules.map((m) => m.kind)));
  const board = {
    ...saved,
    tiles: saved.tiles.map((tile) => {
      if (!tile.modules.some((m) => JOINED[m.kind])) return tile;
      const modules = tile.modules.map((m) => {
        const into = JOINED[m.kind];
        if (!into || kinds.has(into)) return m;
        kinds.add(into);
        return { ...m, kind: into };
      });
      return { ...tile, modules };
    }),
  };
  const has = (tile: BoardTile) => tile.modules.every((m) => specOf(m.kind) !== null);
  if (saved.tiles.every(has)) return saved;
  const tiles = board.tiles.flatMap((tile) => {
    if (has(tile)) return [tile];
    const modules = tile.modules.filter((m) => specOf(m.kind) !== null);
    const shown = tile.modules[tile.active];
    const active = Math.max(0, shown ? modules.indexOf(shown) : 0);
    return modules.length > 0 ? [{ ...tile, modules, active }] : [];
  });
  return { ...board, tiles };
}

/**
 * One answer per saved board and list of custom modules, so the board shown is the same object
 * from render to render, and a module saved or deleted elsewhere is taken into account.
 */
const resolved = new WeakMap<Board, { modules: readonly CustomModuleView[]; board: Board }>();

/** The board to show: the saved one, or the default when none is saved or it is unusable here. */
export function boardOf(saved: Board | null | undefined): Board {
  if (!saved) return DEFAULT_BOARD;
  const modules = customModules();
  const cached = resolved.get(saved);
  if (cached?.modules === modules) return cached.board;
  const kept = known(saved);
  const board = boardProblem(kept) ? DEFAULT_BOARD : kept;
  resolved.set(saved, { modules, board });
  return board;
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
  return checked(board, replaceTile(board, tileId, { ...tile, ...to }));
}

/** The side or corner of a tile a resize holds, as compass points (decision 198). */
export type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** A resize handle in the gap beside a tile, outside Edit layout (decision 218). */
export interface GapHandle {
  tileId: string;
  handle: ResizeHandle;
}

/**
 * The resize handles in the gaps of a board, in the order they are drawn (decision 218): each
 * tile's sides and corners that are not on the board's own edge. Two tiles share a gap, so the
 * shorter sides come first and a longer one lies over them: a press in the gap beside a tall
 * tile moves the whole border, with every tile along it. Corners come last, over the sides' ends.
 * A side that cannot move, as one between folded tiles, has no handle (decision 351).
 */
export function gapHandles(
  tiles: readonly (Rect & { id: string })[],
  moves: (tileId: string, side: "n" | "e" | "s" | "w") => boolean = () => true,
): GapHandle[] {
  const sides: (GapHandle & { cells: number })[] = [];
  const corners: GapHandle[] = [];
  for (const tile of tiles) {
    const free = {
      n: tile.y > 0 && moves(tile.id, "n"),
      e: tile.x + tile.w < BOARD_COLUMNS && moves(tile.id, "e"),
      s: tile.y + tile.h < BOARD_ROWS && moves(tile.id, "s"),
      w: tile.x > 0 && moves(tile.id, "w"),
    };
    for (const side of ["n", "e", "s", "w"] as const) {
      if (!free[side]) continue;
      const cells = side === "n" || side === "s" ? tile.w : tile.h;
      sides.push({ tileId: tile.id, handle: side, cells });
    }
    for (const upDown of ["n", "s"] as const) {
      for (const leftRight of ["w", "e"] as const) {
        if (!free[upDown] || !free[leftRight]) continue;
        corners.push({ tileId: tile.id, handle: `${upDown}${leftRight}` });
      }
    }
  }
  sides.sort((a, b) => a.cells - b.cells);
  return [...sides.map(({ tileId, handle }) => ({ tileId, handle })), ...corners];
}

/**
 * The tile with a new box (decisions 198, 199). Its edges are borders it shares with its
 * neighbours: a tile it grows over gives way, keeping what is left of it on its own side, and
 * the tiles across an edge that pulls back follow it. A neighbour already at its smallest is
 * pushed along instead (`pushed`, decision 351). Null when there is no room for that either. Tiles
 * in `folded` need only their title bar's row (decision 354).
 */
export function reshapeTile(
  board: Board,
  tileId: string,
  rect: Rect,
  folded: readonly string[] = [],
): Board | null {
  const tile = tileById(board, tileId);
  if (!tile) return null;
  if (rect.x < 0 || rect.y < 0) return null;
  if (rect.x + rect.w > BOARD_COLUMNS || rect.y + rect.h > BOARD_ROWS) return null;
  const rest: BoardTile[] = [];
  const gaveWay: Rect[] = [];
  for (const other of board.tiles) {
    if (other.id === tileId) continue;
    if (!overlaps(other, rect)) {
      rest.push({ ...other });
      continue;
    }
    const kept = yielded(other, tile, rect, lowest(other, folded));
    if (!kept) return pushed(board, tile, rect, folded);
    rest.push({ ...other, ...kept });
    gaveWay.push(other);
  }
  /** Those cells, less the ones a tile covers now. */
  const stillEmpty = (rects: readonly Rect[]) => {
    const cells = cellsOf(rects);
    for (const taken of [rect, ...rest]) {
      cellsIn(taken, (cell) => {
        cells[cell] = false;
      });
    }
    return cells;
  };
  // What neighbours gave up beyond the tile's new box goes to whoever lies along it.
  growInto(rest, stillEmpty(gaveWay));
  // Across each edge that pulled back, the tiles there follow it.
  const ways: Way[] = [];
  if (rect.x > tile.x) ways.push("east");
  if (rect.x + rect.w < tile.x + tile.w) ways.push("west");
  if (rect.y > tile.y) ways.push("south");
  if (rect.y + rect.h < tile.y + tile.h) ways.push("north");
  if (ways.length > 0) follow(rest, stillEmpty([tile]), cellsOf([rect, ...rest]), ways);
  const placed = new Map(rest.map((other) => [other.id, other]));
  placed.set(tile.id, { ...tile, ...rect });
  const tiles = board.tiles.flatMap((t) => placed.get(t.id) ?? []);
  return checked(board, { ...board, tiles }, folded);
}

/**
 * One side of a tile moved out over neighbours that cannot all give way in place (decision 351):
 * each keeps its smallest size and moves on, pushing the next one the same way, until one has room
 * to spare. They keep their order: none passes another. Null when the last would leave the board,
 * or when more than one side moved.
 */
function pushed(
  board: Board,
  tile: BoardTile,
  rect: Rect,
  folded: readonly string[],
): Board | null {
  const ways: Way[] = [];
  if (rect.x + rect.w > tile.x + tile.w) ways.push("east");
  if (rect.x < tile.x) ways.push("west");
  if (rect.y + rect.h > tile.y + tile.h) ways.push("south");
  if (rect.y < tile.y) ways.push("north");
  const way = ways[0];
  if (!way || ways.length > 1) return null;
  const rest = board.tiles.filter((other) => other.id !== tile.id).map((other) => ({ ...other }));
  // Measured along the way the side went: how far each tile starts and ends from the far edge
  // behind it, so all four ways are the same sum.
  const across = way === "east" || way === "west";
  const back = way === "west" || way === "north";
  const size = across ? BOARD_COLUMNS : BOARD_ROWS;
  const span = (box: Rect): [number, number] => {
    const start = across ? box.x : box.y;
    const end = start + (across ? box.w : box.h);
    return back ? [size - end, size - start] : [start, end];
  };
  const beside = (a: Rect, b: Rect) =>
    across ? a.y < b.y + b.h && b.y < a.y + a.h : a.x < b.x + b.w && b.x < a.x + a.w;
  const ahead = rest
    .filter((other) => span(other)[0] >= span(tile)[1])
    .sort((a, b) => span(a)[0] - span(b)[0]);
  // Nearest first: each starts where the ones before it end, at its smallest if it must.
  const settled: Rect[] = [rect];
  for (const other of ahead) {
    const [start, end] = span(other);
    const from = Math.max(start, ...settled.filter((s) => beside(s, other)).map((s) => span(s)[1]));
    const min = lowest(other, folded);
    const to = Math.max(end, from + (across ? min.w : min.h));
    if (to > size) return null;
    if (across) {
      other.x = back ? size - to : from;
      other.w = to - from;
    } else {
      other.y = back ? size - to : from;
      other.h = to - from;
    }
    settled.push(other);
  }
  // What they gave up beyond the tile's new box goes to whoever lies along it.
  const placed = new Map(rest.map((other) => [other.id, other]));
  const open = cellsOf(
    board.tiles.filter((was) => {
      const now = placed.get(was.id);
      return now && (now.x !== was.x || now.y !== was.y || now.w !== was.w || now.h !== was.h);
    }),
  );
  for (const taken of [rect, ...rest]) {
    cellsIn(taken, (cell) => {
      open[cell] = false;
    });
  }
  growInto(rest, open);
  placed.set(tile.id, { ...tile, ...rect });
  const tiles = board.tiles.flatMap((t) => placed.get(t.id) ?? []);
  return checked(board, { ...board, tiles }, folded);
}

/**
 * The board with room for every open tile (decision 354). One saved lower than its modules need,
 * while it was folded here or on another device, takes rows from the tiles under it, then from
 * those over it; with none to spare it stays as low as it is. Folded tiles need only their bar.
 */
export function withRoom(board: Board, folded: readonly string[]): Board {
  let next = board;
  for (const { id } of readingOrder(board)) {
    for (let tile = tileById(next, id); tile && !folded.includes(id); tile = tileById(next, id)) {
      if (tile.h >= tileMinimum(tile).h) break;
      const { x, y, w, h } = tile;
      const grown =
        reshapeTile(next, id, { x, y, w, h: h + 1 }, folded) ??
        reshapeTile(next, id, { x, y: y - 1, w, h: h + 1 }, folded);
      if (!grown) break;
      next = grown;
    }
  }
  return next;
}

type Way = "east" | "west" | "south" | "north";

/**
 * Tiles step after an edge that pulled back (decision 199): only the way it went, a row or column
 * at a time, in turns, the chat first. A step needs the whole strip along the tile's side empty
 * and at least one cell of it `vacated` by the edge. So a neighbour comes back to the edge even
 * past cells that were empty before, such as the notch left when the edge had pushed only part of
 * its side; and a tile beside the edge, not across it, stays as it is. Changes its arguments.
 */
function follow(
  tiles: BoardTile[],
  vacated: boolean[],
  taken: boolean[],
  ways: readonly Way[],
): void {
  const claim = (strip: Rect): boolean => {
    if (strip.x < 0 || strip.y < 0) return false;
    if (strip.x + strip.w > BOARD_COLUMNS || strip.y + strip.h > BOARD_ROWS) return false;
    let empty = true;
    let fresh = false;
    cellsIn(strip, (cell) => {
      if (taken[cell]) empty = false;
      else if (vacated[cell]) fresh = true;
    });
    if (!empty || !fresh) return false;
    cellsIn(strip, (cell) => {
      taken[cell] = true;
    });
    return true;
  };
  const turns = [...tiles].sort((a, b) => Number(holdsChat(b)) - Number(holdsChat(a)));
  let grew = true;
  while (grew) {
    grew = false;
    for (const tile of turns) {
      for (const way of ways) {
        if (way === "east" && claim({ x: tile.x + tile.w, y: tile.y, w: 1, h: tile.h })) {
          tile.w += 1;
        } else if (way === "west" && claim({ x: tile.x - 1, y: tile.y, w: 1, h: tile.h })) {
          tile.x -= 1;
          tile.w += 1;
        } else if (way === "south" && claim({ x: tile.x, y: tile.y + tile.h, w: tile.w, h: 1 })) {
          tile.h += 1;
        } else if (way === "north" && claim({ x: tile.x, y: tile.y - 1, w: tile.w, h: 1 })) {
          tile.y -= 1;
          tile.h += 1;
        } else {
          continue;
        }
        grew = true;
      }
    }
  }
}

/**
 * What a neighbour keeps when `tile` grows to `rect` over it: the part on the side it was already
 * on, the larger one when it was past a corner. Null when that is smaller than its modules need.
 */
function yielded(other: BoardTile, tile: BoardTile, rect: Rect, min: Size): Rect | null {
  const right = other.x + other.w;
  const bottom = other.y + other.h;
  const kept: Rect[] = [];
  if (other.x >= tile.x + tile.w)
    kept.push({ ...other, x: rect.x + rect.w, w: right - rect.x - rect.w });
  if (right <= tile.x) kept.push({ ...other, w: rect.x - other.x });
  if (other.y >= tile.y + tile.h)
    kept.push({ ...other, y: rect.y + rect.h, h: bottom - rect.y - rect.h });
  if (bottom <= tile.y) kept.push({ ...other, h: rect.y - other.y });
  const fit = kept
    .map(({ x, y, w, h }) => ({ x, y, w, h }))
    .filter((part) => part.w >= min.w && part.h >= min.h)
    .sort((a, b) => b.w * b.h - a.w * a.h);
  return fit[0] ?? null;
}

/** The module may be added: it is not on the board yet, or it is one that repeats. */
const addable = (board: Board, kind: BoardKind) =>
  specOf(kind) !== null &&
  (specFor(kind).repeatable ||
    !board.tiles.some((tile) => tile.modules.some((m) => m.kind === kind)));

/**
 * At its default size in the first free spot, else at its smallest; with no spot free it takes
 * half of the largest tile, the chat and the projects list last (decision 228). Never as a tab:
 * tabs are the user's to make.
 */
export function addModule(
  board: Board,
  kind: BoardKind,
  ids: { tile: string; module: string },
): Board | null {
  if (!addable(board, kind)) return null;
  const spec = specFor(kind);
  for (const size of [spec.size, spec.min]) {
    const at = firstFree(board, size);
    if (at) {
      const tile: BoardTile = {
        id: ids.tile,
        ...at,
        ...size,
        modules: [{ id: ids.module, kind }],
        active: 0,
      };
      return checked(board, { ...board, tiles: [...board.tiles, tile] });
    }
  }
  const last = (tile: BoardTile) =>
    Number(holdsChat(tile) || tile.modules.some((m) => m.kind === "projects"));
  const hosts = [...board.tiles].sort((a, b) => last(a) - last(b) || b.w * b.h - a.w * a.h);
  for (const host of hosts) {
    // Across its longer side first, so neither half ends up a sliver.
    const sides: SplitSide[] = host.w >= host.h ? ["right", "bottom"] : ["bottom", "right"];
    for (const side of sides) {
      const next = splitTile(board, host.id, side, kind, ids);
      if (next) return next;
    }
  }
  return null;
}

export type SplitSide = "left" | "right" | "top" | "bottom";

/**
 * A new tile on one side of a tile, which gives up that half (decision 228): the cut is as near
 * the middle as both tiles' minimums allow. Null when the tile cannot spare the room.
 */
function splitTile(
  board: Board,
  tileId: string,
  side: SplitSide,
  kind: BoardKind,
  ids: { tile: string; module: string },
): Board | null {
  const host = tileById(board, tileId);
  if (!host || !addable(board, kind)) return null;
  const across = side === "left" || side === "right";
  const need = specFor(kind).min;
  const keep = lowest(host);
  const length = across ? host.w : host.h;
  const least = across ? need.w : need.h;
  const most = length - (across ? keep.w : keep.h);
  if (least > most) return null;
  const part = Math.max(least, Math.min(most, Math.floor(length / 2)));
  const rest = length - part;
  const first = side === "left" || side === "top";
  const fresh = { id: ids.tile, modules: [{ id: ids.module, kind }], active: 0 };
  const [made, kept]: [BoardTile, BoardTile] = across
    ? [
        { ...fresh, x: first ? host.x : host.x + rest, y: host.y, w: part, h: host.h },
        { ...host, x: first ? host.x + part : host.x, w: rest },
      ]
    : [
        { ...fresh, x: host.x, y: first ? host.y : host.y + rest, w: host.w, h: part },
        { ...host, y: first ? host.y + part : host.y, h: rest },
      ];
  return checked(board, { ...board, tiles: [...replaceTile(board, host.id, kept).tiles, made] });
}

/** A tile holds at most this many tabs (`BoardTile` in the contracts). */
const MAX_TABS = 8;

/** A new module as the last tab of a tile, which grows if the module needs more room. */
function joinModule(
  board: Board,
  tileId: string,
  kind: BoardKind,
  ids: { tile: string; module: string },
): Board | null {
  const host = tileById(board, tileId);
  if (!host || holdsChat(host) || !addable(board, kind)) return null;
  if (host.modules.length >= MAX_TABS) return null;
  const modules = [...host.modules, { id: ids.module, kind }];
  const grown = growToMinimum(board, host, { ...host, modules, active: modules.length - 1 });
  return grown ? checked(board, replaceTile(board, host.id, grown)) : null;
}

/**
 * Where a module dragged in from the Add bar is let go (decision 228): on an edge of the board,
 * on a border between tiles (decision 250), on a tile's header, on one side of a tile, or on free
 * cells.
 */
export type ModuleDrop =
  | { how: "dock"; zone: SnapZone }
  | { how: "insert"; seam: Seam }
  | { how: "join"; tileId: string }
  | { how: "split"; tileId: string; side: SplitSide }
  | { how: "place"; cell: Cell };

/** The board with a new module dropped there, or null when the board rules refuse it. */
export function dropModule(
  board: Board,
  kind: BoardKind,
  drop: ModuleDrop,
  ids: { tile: string; module: string },
): Board | null {
  if (drop.how === "join") return joinModule(board, drop.tileId, kind, ids);
  if (drop.how === "split") return splitTile(board, drop.tileId, drop.side, kind, ids);
  if (drop.how === "place") return addModuleAt(board, kind, drop.cell, ids);
  if (!addable(board, kind)) return null;
  // It docks or goes in between as a tile of its default size would.
  const tile: BoardTile = {
    id: ids.tile,
    x: 0,
    y: 0,
    ...specFor(kind).size,
    modules: [{ id: ids.module, kind }],
    active: 0,
  };
  return drop.how === "insert" ? inserted(board, tile, drop.seam) : snapped(board, tile, drop.zone);
}

/**
 * A new tile covering `cell`, for a module added where the user pointed (decision 189): its
 * default size if that fits there, else the largest size down to its minimum, preferring the tile
 * that starts at the cell. Null when the module is already on the board or nothing fits.
 */
export function addModuleAt(
  board: Board,
  kind: BoardKind,
  cell: Cell,
  ids: { tile: string; module: string },
): Board | null {
  const spec = specFor(kind);
  if (!addable(board, kind)) return null;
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
  return checked(board, { ...board, tiles: [...board.tiles, tile] });
}

/**
 * A tile grown in place to fit the modules it has now, or null when there is no room. One that was
 * lower than its own modules need is a folded bar, and keeps its height.
 */
function growToMinimum(board: Board, was: BoardTile, tile: BoardTile): BoardTile | null {
  const min = tileMinimum(tile);
  const h = was.h < tileMinimum(was).h ? tile.h : Math.max(tile.h, min.h);
  const next = { ...tile, w: Math.max(tile.w, min.w), h };
  return fits(board, next, tile.id) ? next : null;
}

export function removeModule(board: Board, moduleId: string): Board | null {
  const tile = tileWithModule(board, moduleId);
  if (!tile || holdsChat(tile)) return null;
  const modules = tile.modules.filter((m) => m.id !== moduleId);
  if (modules.length === 0) return checked(board, replaceTile(board, tile.id, null));
  const active = Math.min(tile.active, modules.length - 1);
  return checked(board, replaceTile(board, tile.id, { ...tile, modules, active }));
}

/** The modules of one tile become tabs of another, which grows if they need more room. */
export function combine(board: Board, tileId: string, intoTileId: string): Board | null {
  const from = tileById(board, tileId);
  const into = tileById(board, intoTileId);
  if (!from || !into || from === into || holdsChat(from) || holdsChat(into)) return null;
  const without = replaceTile(board, from.id, null);
  const modules = [...into.modules, ...from.modules];
  const grown = growToMinimum(without, into, { ...into, modules });
  return grown ? checked(board, replaceTile(without, into.id, grown)) : null;
}

/**
 * The one tile a drop at `rect` lands on, when the dragged tile can trade places with it; null
 * when the drop covers no tile, several, or one the swap would leave too small (decision 188).
 * `drawn` is the board as shown, where folded tiles are bars (decision 351).
 */
export function swapTarget(
  board: Board,
  tileId: string,
  rect: Rect,
  drawn: Board = board,
): string | null {
  const others = drawn.tiles.filter((tile) => tile.id !== tileId && overlaps(tile, rect));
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
  return checked(board, swapped);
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
  return checked(board, { ...board, tiles });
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

/**
 * A drag up or down the tile's own column (decision 354): the board with the tile over or under
 * `target`, the others moving up or down by its height and every tile keeping its size. The same
 * board when it is there already. Null when the two are not in one column, or a tile between them
 * reaches outside it.
 */
export function reorderTile(
  board: Board,
  tileId: string,
  target: string,
  side: "over" | "under",
): Board | null {
  const tile = tileById(board, tileId);
  const other = tileById(board, target);
  if (!tile || !other || tile === other || other.x !== tile.x || other.w !== tile.w) return null;
  const line = side === "over" ? other.y : other.y + other.h;
  const y = line > tile.y ? line - tile.h : line;
  // Beside it already: only the cells between them, if any, would change.
  if (side === "under" ? tile.y === line : tile.y + tile.h === line) return board;
  return slideTile(board, tileId, { x: tile.x, y });
}

const cellsIn = (rect: Rect, visit: (cell: number) => void) => {
  for (let y = rect.y; y < rect.y + rect.h; y++) {
    for (let x = rect.x; x < rect.x + rect.w; x++) visit(y * BOARD_COLUMNS + x);
  }
};

/** The board's cells row by row, true where one of `rects` covers them. */
export function cellsOf(rects: readonly Rect[]): boolean[] {
  const cells: boolean[] = new Array(BOARD_COLUMNS * BOARD_ROWS).fill(false);
  for (const rect of rects) {
    cellsIn(rect, (cell) => {
      cells[cell] = true;
    });
  }
  return cells;
}

/**
 * Grows tiles into the `open` cells and nowhere else: a row or column at a time, in turns, so
 * neighbours share the space, the chat first. Changes the tiles and `open` in place.
 */
export function growInto(tiles: BoardTile[], open: boolean[]): void {
  const claim = (rect: Rect): boolean => {
    if (rect.x < 0 || rect.y < 0) return false;
    if (rect.x + rect.w > BOARD_COLUMNS || rect.y + rect.h > BOARD_ROWS) return false;
    let free = true;
    cellsIn(rect, (cell) => {
      if (!open[cell]) free = false;
    });
    if (!free) return false;
    cellsIn(rect, (cell) => {
      open[cell] = false;
    });
    return true;
  };
  const turns = [...tiles].sort((a, b) => Number(holdsChat(b)) - Number(holdsChat(a)));
  let grew = true;
  while (grew) {
    grew = false;
    for (const tile of turns) {
      if (claim({ x: tile.x - 1, y: tile.y, w: 1, h: tile.h })) {
        tile.x -= 1;
        tile.w += 1;
        grew = true;
      }
      if (claim({ x: tile.x + tile.w, y: tile.y, w: 1, h: tile.h })) {
        tile.w += 1;
        grew = true;
      }
      if (claim({ x: tile.x, y: tile.y - 1, w: tile.w, h: 1 })) {
        tile.y -= 1;
        tile.h += 1;
        grew = true;
      }
      if (claim({ x: tile.x, y: tile.y + tile.h, w: tile.w, h: 1 })) {
        tile.h += 1;
        grew = true;
      }
    }
  }
}

/**
 * Where a dragged tile snaps to (decisions 195, 196): a side at full height, the top or bottom at
 * full width, or a corner at half height.
 */
export type SnapZone =
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "bottom-left"
  | "top-right"
  | "bottom-right";

type Minimum = (tile: BoardTile) => Size;

const turnedTile = (tile: BoardTile): BoardTile => ({
  ...tile,
  x: tile.y,
  y: tile.x,
  w: tile.h,
  h: tile.w,
});

/** The board with rows and columns exchanged, so the rules for columns also work on rows. */
const turned = (board: Board): Board => ({ ...board, tiles: board.tiles.map(turnedTile) });

/**
 * The tile docked against an edge of the board (decisions 195, 196): the left or right edge at
 * full height, a corner at half height, or the top or bottom edge at full width. Against a side
 * it keeps its width, and against the top or bottom its height, up to half the board; it takes
 * less when only that fits. Null when nothing makes room.
 */
export function snapTile(board: Board, tileId: string, zone: SnapZone): Board | null {
  const tile = tileById(board, tileId);
  return tile ? snapped(board, tile, zone) : null;
}

/** `tile` docked at `zone`: a tile of the board, or a new one that joins it (decision 228). */
function snapped(board: Board, tile: BoardTile, zone: SnapZone): Board | null {
  if (zone !== "top" && zone !== "bottom") {
    return dock(board, tile, zone, lowest, (next) => checked(board, next));
  }
  // The top and bottom are the sides of the board turned over: its rows become columns. That
  // works because the grid is square.
  const minimum: Minimum = (tile) => {
    const min = lowest(turnedTile(tile));
    return { w: min.h, h: min.w };
  };
  const side = zone === "top" ? "left" : "right";
  const docked = dock(turned(board), turnedTile(tile), side, minimum, (next) =>
    checked(board, turned(next)) ? next : null,
  );
  return docked && turned(docked);
}

/**
 * The tile against the left or right edge, full height, or in a corner at half height. Room is
 * made in this order:
 * - the spot is empty: the tile drops in;
 * - a corner whose tiles sit within the tile's columns: they keep the other half of the height;
 * - otherwise the rest of the board gives up that many columns (`squeezed`) and the tile takes
 *   the strip, leaving its other half empty when it docks in a corner.
 * The tiles that stay grow into the cells the tile left.
 */
function dock(
  board: Board,
  tile: BoardTile,
  zone: Exclude<SnapZone, "top" | "bottom">,
  minimum: Minimum,
  valid: (board: Board) => Board | null,
): Board | null {
  // A new tile joins the board after the others, and leaves no cells behind for them.
  const all = board.tiles.some((other) => other.id === tile.id)
    ? board.tiles
    : [...board.tiles, tile];
  const left = () => cellsOf(all === board.tiles ? [tile] : []);
  const corner = zone.includes("-");
  const h = corner ? BOARD_ROWS / 2 : BOARD_ROWS;
  const y = zone.startsWith("bottom") ? BOARD_ROWS - h : 0;
  const atRight = zone.endsWith("right");
  const min = minimum(tile);
  if (h < min.h) return null;
  const widest = Math.max(min.w, Math.min(tile.w, BOARD_COLUMNS / 2));
  const others = board.tiles.filter((other) => other.id !== tile.id);
  const spot = (w: number): Rect => ({ x: atRight ? BOARD_COLUMNS - w : 0, y, w, h });
  /** The board with the tile at `at` and the rest grown into what it left. */
  const settle = (rest: BoardTile[], at: Rect, vacated: boolean[]): Board | null => {
    // Nothing grows into the tile's columns: a corner keeps its other half whole, for a tile to
    // dock there.
    cellsIn({ x: at.x, y: 0, w: at.w, h: BOARD_ROWS }, (cell) => {
      vacated[cell] = false;
    });
    growInto(rest, vacated);
    const placed = new Map(rest.map((other) => [other.id, other]));
    placed.set(tile.id, { ...tile, ...at });
    // Tiles keep their order, so the tile itself is still where it was in the list.
    return valid({ ...board, tiles: all.flatMap((t) => placed.get(t.id) ?? []) });
  };

  const dropIn = (at: Rect): Board | null => {
    if (others.some((other) => overlaps(other, at))) return null;
    return settle(
      others.map((other) => ({ ...other })),
      at,
      left(),
    );
  };
  const share = (at: Rect): Board | null => {
    if (!corner) return null;
    const rest: BoardTile[] = [];
    for (const other of others) {
      if (!overlaps(other, at)) {
        rest.push({ ...other });
        continue;
      }
      if (other.x < at.x || other.x + other.w > at.x + at.w) return null;
      // It keeps the rows on the far side of the corner.
      const top = at.y === 0 ? at.h : other.y;
      const bottom = at.y === 0 ? other.y + other.h : at.y;
      if (bottom - top < minimum(other).h) return null;
      rest.push({ ...other, y: top, h: bottom - top });
    }
    return settle(rest, at, left());
  };
  const squeeze = (at: Rect): Board | null => {
    const made = squeezed(others, left(), at.w, atRight, minimum);
    return made ? settle(made.tiles, at, made.open) : null;
  };

  for (const place of [dropIn, share, squeeze]) {
    for (let w = widest; w >= min.w; w--) {
      const next = place(spot(w));
      if (next) return next;
    }
  }
  return null;
}

/**
 * The tiles with `count` columns taken out of the board and an empty strip that wide put back at
 * the left or right edge. Each column taken is the one whose tiles have the most width to spare
 * over their minimum, so an empty column goes first: a full-height column that moves across the
 * board leaves the others their sizes. `open` cells move with their columns. Null when the tiles
 * cannot spare that many.
 */
function squeezed(
  from: readonly BoardTile[],
  open: readonly boolean[],
  count: number,
  atRight: boolean,
  minimum: Minimum,
): { tiles: BoardTile[]; open: boolean[] } | null {
  const tiles = from.map((tile) => ({ ...tile }));
  // The open cells as columns, so a column can be taken out.
  const columns = Array.from({ length: BOARD_COLUMNS }, (_, x) =>
    Array.from({ length: BOARD_ROWS }, (_, y) => open[y * BOARD_COLUMNS + x] === true),
  );
  for (let taken = 0; taken < count; taken++) {
    let best = -1;
    let most = 0;
    for (let column = 0; column < columns.length; column++) {
      let spare = Number.POSITIVE_INFINITY;
      for (const tile of tiles) {
        if (tile.x <= column && column < tile.x + tile.w) {
          spare = Math.min(spare, tile.w - minimum(tile).w);
        }
      }
      if (spare > most) {
        best = column;
        most = spare;
      }
    }
    if (best < 0) return null;
    for (const tile of tiles) {
      if (tile.x > best) tile.x -= 1;
      else if (best < tile.x + tile.w) tile.w -= 1;
    }
    columns.splice(best, 1);
  }
  const strip = Array.from({ length: count }, () => new Array<boolean>(BOARD_ROWS).fill(false));
  const all = atRight ? [...columns, ...strip] : [...strip, ...columns];
  if (!atRight) for (const tile of tiles) tile.x += count;
  const cells: boolean[] = new Array(BOARD_COLUMNS * BOARD_ROWS).fill(false);
  all.forEach((column, x) => {
    column.forEach((isOpen, y) => {
      cells[y * BOARD_COLUMNS + x] = isOpen;
    });
  });
  return { tiles, open: cells };
}

/**
 * A border between tiles, where a dragged tile or a new module goes in between them (decision
 * 250). `rows`: the line between two rows, with tiles stacked across it; `columns`: the line
 * between two columns, with tiles side by side. `at` is the column or row along the line the
 * pointer is on.
 */
export interface Seam {
  axis: "rows" | "columns";
  line: number;
  at: number;
}

/**
 * A border of the board as drawn, as the saved board has it (decision 351): the one between the
 * same two tiles. Null when no two tiles meet there, or they do not on the saved board.
 */
export function savedSeam(board: Board, drawn: Board, seam: Seam): Seam | null {
  if (drawn === board) return seam;
  const rows = seam.axis === "rows";
  const span = (tile: Rect, across: boolean) =>
    across ? [tile.y, tile.y + tile.h] : [tile.x, tile.x + tile.w];
  const along = drawn.tiles.filter((tile) => {
    const [from = 0, to = 0] = span(tile, !rows);
    return from <= seam.at && seam.at < to;
  });
  const before = along.find((tile) => span(tile, rows)[1] === seam.line);
  const after = along.find((tile) => span(tile, rows)[0] === seam.line);
  const a = before && tileById(board, before.id);
  const b = after && tileById(board, after.id);
  if (!a || !b) return null;
  const [line = 0] = span(b, rows);
  if (span(a, rows)[1] !== line) return null;
  const [aFrom = 0, aTo = 0] = span(a, !rows);
  const [bFrom = 0, bTo = 0] = span(b, !rows);
  const at = Math.max(aFrom, bFrom);
  return at < Math.min(aTo, bTo) ? { axis: seam.axis, line, at } : null;
}

/** The tile moved in between the tiles on each side of a border (decision 250). */
export function insertTile(board: Board, tileId: string, seam: Seam): Board | null {
  const tile = tileById(board, tileId);
  return tile ? inserted(board, tile, seam) : null;
}

/** `tile` in between the tiles at a border: a tile of the board, or a new one that joins it. */
function inserted(board: Board, tile: BoardTile, seam: Seam): Board | null {
  if (seam.axis === "rows") {
    return wedge(board, tile, seam.line, seam.at, lowest, (next) => checked(board, next));
  }
  // Between columns is between rows with the board turned over, as docking at the top does.
  const minimum: Minimum = (tile) => {
    const min = lowest(turnedTile(tile));
    return { w: min.h, h: min.w };
  };
  const wedged = wedge(turned(board), turnedTile(tile), seam.line, seam.at, minimum, (next) =>
    checked(board, turned(next)) ? next : null,
  );
  return wedged && turned(wedged);
}

/**
 * The tile wedged into the line between two rows, where a tile above and a tile below meet at
 * column `at`. Those two give up rows to it, each in proportion to its height, and so does every
 * tile along the band it takes: the band is as wide as the tiles it cuts into, so a stack in one
 * column grows by one, and a line that runs under several columns gets a new full-width row. Its
 * height is a fair third of the two tiles' (as if it were the third in their stack), at most its
 * own, at least its modules' minimum; less when the tiles cannot spare that. A tile that moved
 * leaves its cells to its old neighbours.
 */
function wedge(
  board: Board,
  tile: BoardTile,
  line: number,
  at: number,
  minimum: Minimum,
  valid: (board: Board) => Board | null,
): Board | null {
  if (line <= 0 || line >= BOARD_ROWS) return null;
  const others = board.tiles.filter((other) => other.id !== tile.id);
  const moving = others.length < board.tiles.length;
  const along = (other: BoardTile) => other.x <= at && at < other.x + other.w;
  const above = others.find((other) => along(other) && other.y + other.h === line);
  const below = others.find((other) => along(other) && other.y === line);
  if (!above || !below) return null;
  const min = minimum(tile);
  const most = Math.max(min.h, Math.min(tile.h, Math.floor((above.h + below.h) / 3)));
  for (let h = most; h >= min.h; h--) {
    // The rows taken from above the line: in proportion to the two tiles' heights, so each keeps
    // about the same share it had, then further from that.
    const fair = (h * above.h) / (above.h + below.h);
    const shares = Array.from({ length: h + 1 }, (_, up) => up).sort(
      (p, q) => Math.abs(p - fair) - Math.abs(q - fair),
    );
    for (const up of shares) {
      const made = band(others, line, line - up, h, at, min.w, minimum);
      if (!made) continue;
      const open = cellsOf(moving ? [tile] : []);
      for (const taken of [made.band, ...made.tiles]) {
        cellsIn(taken, (cell) => {
          open[cell] = false;
        });
      }
      growInto(made.tiles, open);
      const placed = new Map(made.tiles.map((other) => [other.id, other]));
      placed.set(tile.id, { ...tile, ...made.band });
      const all = moving ? board.tiles : [...board.tiles, tile];
      const next = valid({ ...board, tiles: all.flatMap((t) => placed.get(t.id) ?? []) });
      if (next) return next;
    }
  }
  return null;
}

/**
 * The band of `h` rows from `top` across the line, widened from column `at` until it covers
 * every tile it cuts into whole, and those tiles cut back to their own side of the line. Null
 * when it is narrower than `width`, crosses a tile that crosses the line, or leaves a tile
 * smaller than its modules need.
 */
function band(
  tiles: readonly BoardTile[],
  line: number,
  top: number,
  h: number,
  at: number,
  width: number,
  minimum: Minimum,
): { band: Rect; tiles: BoardTile[] } | null {
  if (top < 0 || top + h > BOARD_ROWS) return null;
  let left = at;
  let right = at + 1;
  let grew = true;
  while (grew) {
    grew = false;
    for (const tile of tiles) {
      if (!overlaps(tile, { x: left, y: top, w: right - left, h })) continue;
      if (tile.x < left || tile.x + tile.w > right) grew = true;
      left = Math.min(left, tile.x);
      right = Math.max(right, tile.x + tile.w);
    }
  }
  if (right - left < width) return null;
  const made: Rect = { x: left, y: top, w: right - left, h };
  const rest: BoardTile[] = [];
  for (const tile of tiles) {
    if (!overlaps(tile, made)) {
      rest.push({ ...tile });
      continue;
    }
    if (tile.y < line && tile.y + tile.h > line) return null;
    const kept =
      tile.y < line ? { y: tile.y, h: top - tile.y } : { y: top + h, h: tile.y + tile.h - top - h };
    if (kept.h < minimum(tile).h) return null;
    rest.push({ ...tile, ...kept });
  }
  return { band: made, tiles: rest };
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
