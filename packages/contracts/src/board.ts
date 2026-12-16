import { z } from "zod/mini";
import { type CustomKind, type CustomModuleView, customKind } from "./modules.ts";

/**
 * The module board: tiles on a fixed snap grid, each showing one module or several as tabs
 * (decision 182). One board for every thread (decision 190).
 */
export const BOARD_COLUMNS = 12;
export const BOARD_ROWS = 12;
export const MAX_TILES = 40;

export const MODULE_KINDS = [
  "chat",
  "terminal",
  "changes",
  "files",
  "preview",
  "usage",
  "commands",
  "projects",
  "todo",
  "mcp",
  "subagents",
] as const;
export type ModuleKind = (typeof MODULE_KINDS)[number];
/** A core module's kind or a custom module's (`custom:<id>`, decision 319). */
export type BoardKind = ModuleKind | CustomKind;

interface Size {
  w: number;
  h: number;
}

export interface ModuleSpec {
  min: Size;
  size: Size;
  repeatable: boolean;
}

/** A module kind's sizes, or null for a kind the board does not know. */
export type SpecOf = (kind: string) => ModuleSpec | null;

/** Each module's smallest and default size in cells, and whether a board may hold it twice. */
export const MODULE_SPECS: Readonly<Record<ModuleKind, ModuleSpec>> = {
  chat: { min: { w: 4, h: 4 }, size: { w: 6, h: 12 }, repeatable: false },
  terminal: { min: { w: 3, h: 2 }, size: { w: 6, h: 4 }, repeatable: false },
  changes: { min: { w: 3, h: 3 }, size: { w: 6, h: 8 }, repeatable: false },
  files: { min: { w: 3, h: 3 }, size: { w: 6, h: 8 }, repeatable: false },
  preview: { min: { w: 3, h: 3 }, size: { w: 6, h: 8 }, repeatable: false },
  // Context joined it (decision 252).
  usage: { min: { w: 2, h: 1 }, size: { w: 3, h: 3 }, repeatable: false },
  commands: { min: { w: 2, h: 2 }, size: { w: 3, h: 4 }, repeatable: false },
  // The project and thread list, once the app's sidebar (decision 191).
  projects: { min: { w: 2, h: 4 }, size: { w: 3, h: 12 }, repeatable: false },
  // The folder's TODO.md as a list (decision 240).
  todo: { min: { w: 2, h: 2 }, size: { w: 3, h: 6 }, repeatable: false },
  // The thread's MCP servers, their state and the calls to them (decision 275).
  mcp: { min: { w: 2, h: 2 }, size: { w: 3, h: 6 }, repeatable: false },
  // The thread's subagents, what each is doing and its tokens (decision 333).
  subagents: { min: { w: 2, h: 2 }, size: { w: 3, h: 6 }, repeatable: false },
};

export function isModuleKind(kind: string): kind is ModuleKind {
  return (MODULE_KINDS as readonly string[]).includes(kind);
}

/** The core modules only. */
export const coreSpecOf: SpecOf = (kind) => (isModuleKind(kind) ? MODULE_SPECS[kind] : null);

/** The core modules, then these custom ones; a custom module is never on a board twice. */
export function specsWith(modules: readonly CustomModuleView[]): SpecOf {
  const custom = new Map<string, ModuleSpec>(
    modules.map((m) => [customKind(m.id), { min: m.min, size: m.size, repeatable: false }]),
  );
  return (kind) => coreSpecOf(kind) ?? custom.get(kind) ?? null;
}

const BoardItemId = z.string().check(z.minLength(1), z.maxLength(64));

/** The kind stays a plain string so a board saved by a newer client still parses. */
export const BoardModule = z.object({
  id: BoardItemId,
  kind: z.string().check(z.minLength(1), z.maxLength(64)),
});
export type BoardModule = z.infer<typeof BoardModule>;

export const BoardTile = z.object({
  id: BoardItemId,
  x: z.int().check(z.gte(0), z.lte(BOARD_COLUMNS - 1)),
  y: z.int().check(z.gte(0), z.lte(BOARD_ROWS - 1)),
  w: z.int().check(z.gte(1), z.lte(BOARD_COLUMNS)),
  h: z.int().check(z.gte(1), z.lte(BOARD_ROWS)),
  /** Shown as tabs, in this order. */
  modules: z.array(BoardModule).check(z.minLength(1), z.maxLength(8)),
  /** The tab showing. */
  active: z.int().check(z.nonnegative()),
});
export type BoardTile = z.infer<typeof BoardTile>;

export const Board = z.object({
  version: z.literal(1),
  tiles: z.array(BoardTile).check(z.maxLength(MAX_TILES)),
});
export type Board = z.infer<typeof Board>;

/**
 * The first rule a board breaks, in English for logs and rejections; null when it is fine. A tile
 * may be lower than its modules need: a device that shows it folded gives its rows to others, and
 * the web client makes room for it again when it opens (decision 354).
 */
export function boardProblem(board: Board, specOf: SpecOf = coreSpecOf): string | null {
  for (const tile of board.tiles) {
    if (tile.x + tile.w > BOARD_COLUMNS || tile.y + tile.h > BOARD_ROWS) {
      return `Tile ${tile.id} goes past the edge of the board.`;
    }
  }
  for (const tile of board.tiles) {
    for (const module of tile.modules) {
      if (!specOf(module.kind)) return `Unknown module "${module.kind}".`;
    }
  }
  const ids = new Set<string>();
  for (const tile of board.tiles) {
    for (const id of [tile.id, ...tile.modules.map((m) => m.id)]) {
      if (ids.has(id)) return `The id ${id} is used twice.`;
      ids.add(id);
    }
  }
  const chats = board.tiles.filter((tile) => tile.modules.some((m) => m.kind === "chat"));
  if (chats.length !== 1 || chats.flatMap((tile) => tile.modules).length !== 1) {
    return "A board has exactly one chat, alone in its tile.";
  }
  const seen = new Set<string>();
  for (const module of board.tiles.flatMap((tile) => tile.modules)) {
    if (seen.has(module.kind) && !specOf(module.kind)?.repeatable) {
      return `The ${module.kind} module is on the board twice.`;
    }
    seen.add(module.kind);
  }
  for (const tile of board.tiles) {
    const min = tileMinimum(tile, specOf);
    if (tile.w < min.w) return `Tile ${tile.id} is narrower than its modules.`;
    if (tile.active >= tile.modules.length) return `Tile ${tile.id} shows a tab it does not have.`;
  }
  const taken: boolean[] = new Array(BOARD_COLUMNS * BOARD_ROWS).fill(false);
  for (const tile of board.tiles) {
    for (let y = tile.y; y < tile.y + tile.h; y++) {
      for (let x = tile.x; x < tile.x + tile.w; x++) {
        if (taken[y * BOARD_COLUMNS + x]) return `Tile ${tile.id} overlaps another tile.`;
        taken[y * BOARD_COLUMNS + x] = true;
      }
    }
  }
  return null;
}

/** The smallest a tile may be: the largest minimum of the modules it holds. */
export function tileMinimum(tile: Pick<BoardTile, "modules">, specOf: SpecOf = coreSpecOf): Size {
  let w = 1;
  let h = 1;
  for (const module of tile.modules) {
    const spec = specOf(module.kind);
    if (!spec) continue;
    w = Math.max(w, spec.min.w);
    h = Math.max(h, spec.min.h);
  }
  return { w, h };
}

/** The board without that module: it leaves every tile, and a tile left empty goes too. */
export function withoutKind(board: Board, kind: string): Board {
  const tiles: BoardTile[] = [];
  for (const tile of board.tiles) {
    const modules = tile.modules.filter((m) => m.kind !== kind);
    if (modules.length === tile.modules.length) {
      tiles.push(tile);
      continue;
    }
    if (modules.length === 0) continue;
    const showing = tile.modules[tile.active];
    const active = showing ? modules.indexOf(showing) : -1;
    tiles.push({ ...tile, modules, active: Math.max(active, 0) });
  }
  return { ...board, tiles };
}
