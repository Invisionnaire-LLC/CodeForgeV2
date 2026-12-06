import { type Board, boardProblem } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import {
  addModule,
  addModuleAt,
  boardOf,
  combine,
  firstFree,
  moveTile,
  readingOrder,
  removeModule,
  resizeTile,
  setActive,
  slideTarget,
  slideTile,
  swapTarget,
  swapTiles,
} from "./grid.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";

const ids = { tile: "t_new", module: "m_new" };
const tileOf = (board: Board | null, kind: string) =>
  board?.tiles.find((t) => t.modules.some((m) => m.kind === kind));
const moduleId = (board: Board, kind: string) =>
  board.tiles.flatMap((t) => t.modules).find((m) => m.kind === kind)?.id ?? "";

describe("board layouts", () => {
  it("the default board and every starting layout follow the board rules", () => {
    expect(boardProblem(DEFAULT_BOARD)).toBeNull();
    for (const board of Object.values(PRESETS)) expect(boardProblem(board)).toBeNull();
  });

  it("falls back to the default board when none is saved or the saved one is broken", () => {
    expect(boardOf(null)).toBe(DEFAULT_BOARD);
    const broken: Board = {
      ...DEFAULT_BOARD,
      tiles: DEFAULT_BOARD.tiles.map((t, i) =>
        i === 0 ? t : { ...t, modules: [{ id: "w", kind: "weather" }], active: 0 },
      ),
    };
    expect(boardOf(broken)).toBe(DEFAULT_BOARD);
  });
});

describe("board grid", () => {
  it("moves a tile only to free cells", () => {
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    expect(moveTile(DEFAULT_BOARD, terminal?.id ?? "", { x: 0, y: 0 })).toBeNull();
    const tiles = removeModule(PRESETS.tiles, moduleId(PRESETS.tiles, "context"));
    if (!tiles) throw new Error("expected a board");
    const usage = tileOf(tiles, "usage");
    const free = firstFree(
      { ...tiles, tiles: tiles.tiles.filter((t) => t !== usage) },
      {
        w: usage?.w ?? 0,
        h: usage?.h ?? 0,
      },
    );
    expect(free).not.toBeNull();
    const moved = moveTile(tiles, usage?.id ?? "", { x: 10, y: 6 });
    expect(tileOf(moved, "usage")).toMatchObject({ x: 10, y: 6 });
  });

  it("clamps a resize to the module's minimum and the board edge", () => {
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    const small = resizeTile(DEFAULT_BOARD, terminal?.id ?? "", { w: 1, h: 1 });
    expect(tileOf(small, "terminal")).toMatchObject({ w: 3, h: 2 });
    const wide = resizeTile(DEFAULT_BOARD, terminal?.id ?? "", { w: 20, h: 4 });
    expect(tileOf(wide, "terminal")).toMatchObject({ w: 9, h: 4 });
  });

  it("adds a module in free space, or as a tab when the board is full", () => {
    const onDefault = addModule(DEFAULT_BOARD, "usage", ids);
    const host = tileOf(onDefault, "usage");
    expect(host?.modules.map((m) => m.kind)).toEqual(["terminal", "usage"]);
    expect(host?.active).toBe(1);
    const tiles = removeModule(PRESETS.tiles, moduleId(PRESETS.tiles, "usage"));
    const added = addModule(tiles ?? PRESETS.tiles, "usage", ids);
    expect(tileOf(added, "usage")?.modules).toHaveLength(1);
  });

  it("adds a module where the user pointed, as large as fits there", () => {
    const freed = removeModule(DEFAULT_BOARD, moduleId(DEFAULT_BOARD, "terminal"));
    if (!freed) throw new Error("expected a board");
    // The bottom four rows are empty: usage starts at the pointed cell at its default size.
    const usage = tileOf(addModuleAt(freed, "usage", { x: 4, y: 9 }, ids), "usage");
    expect(usage).toMatchObject({ x: 4, y: 9 });
    // Pointing at the last column slides the tile left so it still covers that cell.
    const edge = tileOf(addModuleAt(freed, "terminal", { x: 11, y: 11 }, ids), "terminal");
    expect(edge && edge.x <= 11 && edge.x + edge.w === 12 && edge.y + edge.h === 12).toBe(true);
    expect(addModuleAt(DEFAULT_BOARD, "usage", { x: 0, y: 0 }, ids)).toBeNull();
  });

  it("refuses a second copy of a module", () => {
    expect(addModule(DEFAULT_BOARD, "changes", ids)).toBeNull();
  });

  it("never removes the chat, and drops a tile left empty", () => {
    expect(removeModule(DEFAULT_BOARD, moduleId(DEFAULT_BOARD, "chat"))).toBeNull();
    const without = removeModule(DEFAULT_BOARD, moduleId(DEFAULT_BOARD, "terminal"));
    expect(without?.tiles).toHaveLength(DEFAULT_BOARD.tiles.length - 1);
  });

  it("does not combine anything with the chat", () => {
    const chat = tileOf(DEFAULT_BOARD, "chat");
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    expect(combine(DEFAULT_BOARD, terminal?.id ?? "", chat?.id ?? "")).toBeNull();
    expect(combine(DEFAULT_BOARD, chat?.id ?? "", terminal?.id ?? "")).toBeNull();
  });

  it("combines two tiles as tabs", () => {
    const changes = tileOf(DEFAULT_BOARD, "changes");
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    const both = combine(DEFAULT_BOARD, terminal?.id ?? "", changes?.id ?? "");
    expect(tileOf(both, "terminal")?.modules.map((m) => m.kind)).toEqual([
      "changes",
      "files",
      "preview",
      "terminal",
    ]);
    expect(both?.tiles).toHaveLength(DEFAULT_BOARD.tiles.length - 1);
  });

  it("swaps two tiles when one is dropped on the other", () => {
    const chat = tileOf(DEFAULT_BOARD, "chat");
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    const target = swapTarget(DEFAULT_BOARD, terminal?.id ?? "", { x: 1, y: 1, w: 12, h: 4 });
    expect(target).toBeNull(); // covers the chat and the changes tile
    const onChat = swapTarget(DEFAULT_BOARD, terminal?.id ?? "", { x: 3, y: 0, w: 4, h: 4 });
    expect(onChat).toBe(chat?.id);
    const swapped = swapTiles(DEFAULT_BOARD, terminal?.id ?? "", chat?.id ?? "");
    expect(tileOf(swapped, "terminal")).toMatchObject({ x: 3, y: 0, w: 5, h: 8 });
    expect(tileOf(swapped, "chat")).toMatchObject({ x: 3, y: 8, w: 9, h: 4 });
  });

  it("slides a tile across its neighbours, which shift into the space it left", () => {
    // The projects column covers two tiles wherever it lands on the full default board, so it
    // neither moves nor swaps; it crosses to the right edge and everything else shifts left.
    const projects = tileOf(DEFAULT_BOARD, "projects")?.id ?? "";
    expect(swapTarget(DEFAULT_BOARD, projects, { x: 5, y: 0, w: 3, h: 12 })).toBeNull();
    expect(slideTile(DEFAULT_BOARD, projects, { x: 5, y: 0 })).toBeNull(); // splits the terminal
    expect(slideTarget(DEFAULT_BOARD, projects, { x: 1, y: 0 })).toEqual({ x: 9, y: 0 });
    const right = slideTile(DEFAULT_BOARD, projects, { x: 9, y: 0 });
    expect(tileOf(right, "projects")).toMatchObject({ x: 9, y: 0, w: 3, h: 12 });
    expect(tileOf(right, "chat")).toMatchObject({ x: 0, y: 0, w: 5, h: 8 });
    expect(tileOf(right, "changes")).toMatchObject({ x: 5, y: 0, w: 4, h: 8 });
    expect(tileOf(right, "terminal")).toMatchObject({ x: 0, y: 8, w: 9, h: 4 });
    // And back again.
    if (!right) throw new Error("expected a board");
    expect(slideTarget(right, projects, { x: 4, y: 0 })).toEqual({ x: 0, y: 0 });
    expect(slideTile(right, projects, { x: 0, y: 0 })).toEqual(DEFAULT_BOARD);

    // Up and down work the same way: the terminal goes above the chat and the changes tile.
    const terminal = tileOf(DEFAULT_BOARD, "terminal")?.id ?? "";
    expect(slideTarget(DEFAULT_BOARD, terminal, { x: 3, y: 5 })).toEqual({ x: 3, y: 0 });
    const top = slideTile(DEFAULT_BOARD, terminal, { x: 3, y: 0 });
    expect(tileOf(top, "terminal")).toMatchObject({ x: 3, y: 0 });
    expect(tileOf(top, "chat")).toMatchObject({ x: 3, y: 4 });
    expect(tileOf(top, "projects")).toMatchObject({ x: 0, y: 0 });

    // The nearest spot wins: on the Tiles layout the column can stop between chat and the rest.
    const tiles = tileOf(PRESETS.tiles, "projects")?.id ?? "";
    expect(slideTarget(PRESETS.tiles, tiles, { x: 4, y: 0 })).toEqual({ x: 5, y: 0 });
    expect(slideTarget(PRESETS.tiles, tiles, { x: 8, y: 0 })).toEqual({ x: 9, y: 0 });
    // Not along one axis, off the board, or nowhere to go: no slide.
    expect(slideTile(DEFAULT_BOARD, terminal, { x: 0, y: 0 })).toBeNull();
    expect(slideTile(DEFAULT_BOARD, projects, { x: 10, y: 0 })).toBeNull();
    expect(slideTarget(DEFAULT_BOARD, projects, { x: 0, y: 0 })).toBeNull();
    // On the Columns layout the taller chat stands in the way of the projects list.
    const list = tileOf(PRESETS.columns, "projects")?.id ?? "";
    expect(slideTarget(PRESETS.columns, list, { x: 4, y: 0 })).toBeNull();
  });

  it("switches the tab a tile shows", () => {
    const changes = tileOf(DEFAULT_BOARD, "changes");
    expect(tileOf(setActive(DEFAULT_BOARD, changes?.id ?? "", 2), "changes")?.active).toBe(2);
  });

  it("orders tiles top to bottom, then left to right, for narrow screens", () => {
    const order = readingOrder(PRESETS.columns).map((t) => [t.x, t.y]);
    expect(order[0]).toEqual([0, 0]);
    for (let i = 1; i < order.length; i++) {
      const [px, py] = order[i - 1] as [number, number];
      const [x, y] = order[i] as [number, number];
      expect(py < y || (py === y && px < x)).toBe(true);
    }
  });
});
