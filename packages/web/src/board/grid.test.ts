import {
  type Board,
  boardProblem,
  type CustomModuleView,
  customKind,
  type ModuleKind,
} from "@codeforge/contracts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setCustomModules } from "./customModules.ts";
import {
  addModule,
  addModuleAt,
  boardOf,
  combine,
  dropModule,
  firstFree,
  fits,
  gapHandles,
  insertTile,
  moveTile,
  readingOrder,
  removeModule,
  reshapeTile,
  resizeTile,
  setActive,
  slideTarget,
  slideTile,
  snapTile,
  stretched,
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

  it("keeps a saved board that holds a module this client does not have, without it", () => {
    // Git was a module of its own until it joined Changes (decision 231).
    const saved: Board = {
      ...DEFAULT_BOARD,
      tiles: [
        ...DEFAULT_BOARD.tiles.map((t) =>
          t.id === "t_work"
            ? { ...t, h: 6, modules: [{ id: "m_git", kind: "git" }, ...t.modules], active: 2 }
            : t.id === "t_terminal"
              ? { ...t, w: 6 }
              : t,
        ),
        { id: "t_old", x: 9, y: 8, w: 3, h: 4, modules: [{ id: "m_old", kind: "git" }], active: 0 },
      ],
    };
    const board = boardOf(saved);
    expect(boardProblem(board)).toBeNull();
    expect(board.tiles.map((t) => t.id)).toEqual(DEFAULT_BOARD.tiles.map((t) => t.id));
    // The tab that was showing still is.
    const work = tileOf(board, "changes");
    expect(work?.modules.map((m) => m.kind)).toEqual(["changes", "files", "preview"]);
    expect(work?.modules[work.active]?.kind).toBe("files");
    expect(tileOf(board, "terminal")).toMatchObject({ x: 3, y: 8, w: 6, h: 4 });
    // The same saved board gives the same object, so nothing redraws for it.
    expect(boardOf(saved)).toBe(board);
  });

  it("turns a saved Context module into Usage, or drops it beside one (decision 252)", () => {
    const old = (kinds: string[]): Board => ({
      version: 1,
      tiles: [
        ...DEFAULT_BOARD.tiles.map((t) => (t.id === "t_terminal" ? { ...t, w: 5 } : t)),
        ...kinds.map((kind, i) => ({
          id: `t_${kind}`,
          x: 8 + i * 2,
          y: 8,
          w: 2,
          h: 4,
          modules: [{ id: `m_${kind}`, kind }],
          active: 0,
        })),
      ],
    });
    const alone = boardOf(old(["context"]));
    expect(boardProblem(alone)).toBeNull();
    expect(tileOf(alone, "usage")).toMatchObject({ id: "t_context", x: 8, y: 8 });
    const both = boardOf(old(["usage", "context"]));
    expect(boardProblem(both)).toBeNull();
    expect(both.tiles.map((t) => t.id)).not.toContain("t_context");
    expect(tileOf(both, "usage")?.id).toBe("t_usage");
  });
});

describe("board grid", () => {
  it("moves a tile only to free cells", () => {
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    expect(moveTile(DEFAULT_BOARD, terminal?.id ?? "", { x: 0, y: 0 })).toBeNull();
    const tiles = removeModule(PRESETS.tiles, moduleId(PRESETS.tiles, "terminal"));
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
    expect(moveTile(tiles, usage?.id ?? "", { x: 7, y: 9 })).toBeNull();
    const moved = moveTile(tiles, usage?.id ?? "", { x: 8, y: 9 });
    expect(tileOf(moved, "usage")).toMatchObject({ x: 8, y: 9 });
  });

  it("clamps a resize to the module's minimum and the board edge", () => {
    const terminal = tileOf(DEFAULT_BOARD, "terminal");
    const small = resizeTile(DEFAULT_BOARD, terminal?.id ?? "", { w: 1, h: 1 });
    expect(tileOf(small, "terminal")).toMatchObject({ w: 3, h: 2 });
    const wide = resizeTile(DEFAULT_BOARD, terminal?.id ?? "", { w: 20, h: 4 });
    expect(tileOf(wide, "terminal")).toMatchObject({ w: 9, h: 4 });
  });

  it("resizes from any side or corner: the edge held follows the pointer", () => {
    const chat = tileOf(DEFAULT_BOARD, "chat");
    if (!chat) throw new Error("expected the chat");
    // The chat is at column 3, row 0, 5 by 8, and needs 4 by 4.
    expect(stretched(chat, "e", { x: 9, y: 5 })).toEqual({ x: 3, y: 0, w: 7, h: 8 });
    expect(stretched(chat, "w", { x: 1, y: 5 })).toEqual({ x: 1, y: 0, w: 7, h: 8 });
    expect(stretched(chat, "s", { x: 0, y: 9 })).toEqual({ x: 3, y: 0, w: 5, h: 10 });
    expect(stretched(chat, "n", { x: 0, y: 2 })).toEqual({ x: 3, y: 2, w: 5, h: 6 });
    expect(stretched(chat, "nw", { x: 2, y: 1 })).toEqual({ x: 2, y: 1, w: 6, h: 7 });
    expect(stretched(chat, "ne", { x: 9, y: 1 })).toEqual({ x: 3, y: 1, w: 7, h: 7 });
    expect(stretched(chat, "sw", { x: 2, y: 9 })).toEqual({ x: 2, y: 0, w: 6, h: 10 });
    expect(stretched(chat, "se", { x: 8, y: 9 })).toEqual({ x: 3, y: 0, w: 6, h: 10 });
    // Never smaller than its modules need: the edge stops and the opposite one stays.
    expect(stretched(chat, "w", { x: 7, y: 0 })).toEqual({ x: 4, y: 0, w: 4, h: 8 });
    expect(stretched(chat, "n", { x: 0, y: 11 })).toEqual({ x: 3, y: 4, w: 5, h: 4 });
    expect(stretched(chat, "e", { x: 0, y: 0 })).toEqual({ x: 3, y: 0, w: 4, h: 8 });
  });

  it("lists the gap handles of a board, the longer side over the shorter (decision 218)", () => {
    const names = (tiles: { id: string; x: number; y: number; w: number; h: number }[]) =>
      gapHandles(tiles).map((grip) => `${grip.tileId}:${grip.handle}`);
    // In the middle of the board every side and corner can move; at its edge, none.
    expect(names([{ id: "a", x: 3, y: 2, w: 5, h: 6 }])).toEqual([
      "a:n",
      "a:s",
      "a:e",
      "a:w",
      "a:nw",
      "a:ne",
      "a:sw",
      "a:se",
    ]);
    expect(names([{ id: "a", x: 0, y: 0, w: 12, h: 12 }])).toEqual([]);
    // A tall tile beside two stacked ones: its side comes after theirs, so a press in the gap
    // moves the whole border; corners come last, over the ends of the sides.
    expect(
      names([
        { id: "a", x: 0, y: 0, w: 6, h: 12 },
        { id: "b", x: 6, y: 0, w: 6, h: 6 },
        { id: "c", x: 6, y: 6, w: 6, h: 6 },
      ]),
    ).toEqual(["b:s", "b:w", "c:n", "c:w", "a:e", "b:sw", "c:nw"]);
  });

  it("moves the border a tile shares with its neighbours: they give way, or follow", () => {
    const at = (board: Board | null, kind: string) => {
      const tile = tileOf(board, kind);
      return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
    };
    const chat = tileOf(DEFAULT_BOARD, "chat")?.id ?? "";
    const terminal = tileOf(DEFAULT_BOARD, "terminal")?.id ?? "";

    // The chat grows right and the changes tile gives way; pulled back, it follows.
    const wider = reshapeTile(DEFAULT_BOARD, chat, { x: 3, y: 0, w: 6, h: 8 });
    expect(at(wider, "chat")).toEqual([3, 0, 6, 8]);
    expect(at(wider, "changes")).toEqual([9, 0, 3, 8]);
    if (!wider) throw new Error("expected a board");
    expect(reshapeTile(wider, chat, { x: 3, y: 0, w: 5, h: 8 })).toEqual(DEFAULT_BOARD);
    // The changes tile is now at its narrowest: the border goes no further.
    expect(reshapeTile(wider, chat, { x: 3, y: 0, w: 7, h: 8 })).toBeNull();

    // Left over the projects list, which keeps its full height; the terminal follows below.
    const left = reshapeTile(DEFAULT_BOARD, chat, { x: 2, y: 0, w: 6, h: 8 });
    expect(at(left, "projects")).toEqual([0, 0, 2, 12]);
    expect(at(left, "terminal")).toEqual([2, 8, 10, 4]);

    // Down over the terminal, and the changes tile beside the chat follows.
    const taller = reshapeTile(DEFAULT_BOARD, chat, { x: 3, y: 0, w: 5, h: 9 });
    expect(at(taller, "terminal")).toEqual([3, 9, 9, 3]);
    expect(at(taller, "changes")).toEqual([8, 0, 4, 9]);

    // The terminal's top edge up: both tiles above give way.
    const up = reshapeTile(DEFAULT_BOARD, terminal, { x: 3, y: 6, w: 9, h: 6 });
    expect(at(up, "chat")).toEqual([3, 0, 5, 6]);
    expect(at(up, "changes")).toEqual([8, 0, 4, 6]);

    // An edge with nothing beside it leaves empty cells.
    const short = reshapeTile(DEFAULT_BOARD, terminal, { x: 3, y: 8, w: 9, h: 2 });
    expect(short && fits(short, { x: 3, y: 10, w: 9, h: 2 })).toBe(true);

    for (const board of [wider, left, taller, up, short]) {
      expect(board && boardProblem(board)).toBeNull();
    }
    expect(reshapeTile(DEFAULT_BOARD, chat, { x: 3, y: 0, w: 10, h: 8 })).toBeNull();
  });

  it("brings a neighbour back to an edge that pushed only part of its side", () => {
    const at = (board: Board | null, kind: string) => {
      const tile = tileOf(board, kind);
      return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
    };
    const one = (id: string, kind: string, x: number, y: number, w: number, h: number) => ({
      id,
      x,
      y,
      w,
      h,
      modules: [{ id: `m_${id}`, kind }],
      active: 0,
    });
    // The terminal lies under four of the chat's five columns; the fifth has nothing under it.
    const board: Board = {
      version: 1,
      tiles: [
        one("p", "projects", 0, 0, 3, 6),
        one("c", "chat", 3, 0, 5, 8),
        one("w", "changes", 8, 0, 4, 8),
        one("t", "terminal", 0, 8, 7, 4),
      ],
    };
    expect(boardProblem(board)).toBeNull();

    // Its top edge goes up two rows: the chat gives way along its whole side, which leaves a
    // notch beside the terminal that no tile can take.
    const up = reshapeTile(board, "t", { x: 0, y: 6, w: 7, h: 6 });
    expect(at(up, "chat")).toEqual([3, 0, 5, 6]);
    expect(up && fits(up, { x: 7, y: 6, w: 1, h: 2 })).toBe(true);
    // Back down: the chat comes back to the edge, past the notch.
    const down = reshapeTile(up ?? board, "t", { x: 0, y: 8, w: 7, h: 4 });
    expect(at(down, "chat")).toEqual([3, 0, 5, 8]);
    expect(at(down, "terminal")).toEqual([0, 8, 7, 4]);
    // The projects list was across that edge too, so it follows as well.
    expect(at(down, "projects")).toEqual([0, 0, 3, 8]);

    // Only tiles across the edge follow. The terminal's right edge pulls back: the chat is above
    // it, not across that edge, and does not drop into the space.
    const narrow = reshapeTile(board, "t", { x: 0, y: 8, w: 3, h: 4 });
    expect(at(narrow, "chat")).toEqual([3, 0, 5, 8]);
    expect(narrow && fits(narrow, { x: 3, y: 8, w: 9, h: 4 })).toBe(true);
    // And out again is the board it started as.
    expect(reshapeTile(narrow ?? board, "t", { x: 0, y: 8, w: 7, h: 4 })).toEqual(board);
  });

  it("adds a module in free space, or beside the largest tile when the board is full", () => {
    // Never as a tab (decision 228): the terminal, the largest tile that is not the chat or the
    // projects list, gives up its right half.
    const onDefault = addModule(DEFAULT_BOARD, "usage", ids);
    expect(tileOf(onDefault, "usage")).toMatchObject({ x: 8, y: 8, w: 4, h: 4 });
    expect(tileOf(onDefault, "usage")?.modules).toHaveLength(1);
    expect(tileOf(onDefault, "terminal")).toMatchObject({ x: 3, y: 8, w: 5, h: 4 });
    const tiles = removeModule(PRESETS.tiles, moduleId(PRESETS.tiles, "usage"));
    const added = addModule(tiles ?? PRESETS.tiles, "usage", ids);
    expect(tileOf(added, "usage")).toMatchObject({ x: 8, y: 6 });
    expect(tileOf(added, "usage")?.modules).toHaveLength(1);
  });

  it("splits the chat only when there is no other tile to split", () => {
    const tile = (id: string, kind: string, x: number, w: number) => ({
      id,
      x,
      y: 0,
      w,
      h: 12,
      modules: [{ id: `m_${kind}`, kind }],
      active: 0,
    });
    const board: Board = {
      version: 1,
      tiles: [tile("p", "projects", 0, 3), tile("c", "chat", 3, 9)],
    };
    // The chat is taller than wide in cells, so it gives up its lower half.
    const added = addModule(board, "commands", ids);
    expect(tileOf(added, "commands")).toMatchObject({ x: 3, y: 6, w: 9, h: 6 });
    expect(tileOf(added, "chat")).toMatchObject({ x: 3, y: 0, w: 9, h: 6 });
    // With another tile on the board, that one is split and the chat keeps its size.
    const more: Board = {
      version: 1,
      tiles: [tile("p", "projects", 0, 3), tile("c", "chat", 3, 6), tile("u", "usage", 9, 3)],
    };
    const beside = addModule(more, "commands", ids);
    expect(tileOf(beside, "commands")).toMatchObject({ x: 9, y: 6, w: 3, h: 6 });
    expect(tileOf(beside, "chat")).toMatchObject({ x: 3, y: 0, w: 6, h: 12 });
  });

  it("drops a new module on a tile's side: the tile gives up that half (decision 228)", () => {
    const at = (board: Board | null, kind: string) => {
      const tile = tileOf(board, kind);
      return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
    };
    const split = (
      tileId: string,
      side: "left" | "right" | "top" | "bottom",
      kind: ModuleKind = "usage",
    ) => dropModule(DEFAULT_BOARD, kind, { how: "split", tileId, side }, ids);
    // The work tile is 4 by 8 at column 8.
    expect(at(split("t_work", "top"), "usage")).toEqual([8, 0, 4, 4]);
    expect(at(split("t_work", "top"), "changes")).toEqual([8, 4, 4, 4]);
    expect(at(split("t_work", "bottom"), "usage")).toEqual([8, 4, 4, 4]);
    expect(at(split("t_work", "bottom"), "changes")).toEqual([8, 0, 4, 4]);
    // Its modules need three columns, so only one is left over: less than usage needs.
    expect(split("t_work", "left")).toBeNull();
    // The chat can be split, unlike joined: 5 wide, it keeps its four columns... which leaves one.
    expect(split("t_chat", "right")).toBeNull();
    expect(at(split("t_chat", "bottom"), "usage")).toEqual([3, 4, 5, 4]);
    expect(at(split("t_chat", "bottom"), "chat")).toEqual([3, 0, 5, 4]);
    // An odd length: the new tile takes the smaller part, on the side asked for.
    expect(at(split("t_terminal", "left"), "usage")).toEqual([3, 8, 4, 4]);
    expect(at(split("t_terminal", "left"), "terminal")).toEqual([7, 8, 5, 4]);
    expect(at(split("t_terminal", "right"), "usage")).toEqual([8, 8, 4, 4]);
    // A module already on the board is not added twice.
    expect(split("t_terminal", "right", "files")).toBeNull();
    for (const side of ["top", "bottom", "left", "right"] as const) {
      const next = split("t_terminal", side);
      if (next) expect(boardProblem(next)).toBeNull();
    }
  });

  it("drops a new module on a header as a tab, on an edge docked, on free cells placed", () => {
    const joined = dropModule(DEFAULT_BOARD, "usage", { how: "join", tileId: "t_work" }, ids);
    const host = tileOf(joined, "usage");
    expect(host?.modules.map((m) => m.kind)).toEqual(["changes", "files", "preview", "usage"]);
    expect(host?.active).toBe(3);
    expect(dropModule(DEFAULT_BOARD, "usage", { how: "join", tileId: "t_chat" }, ids)).toBeNull();

    // Docked right at its default width: the rest of the board gives up three columns.
    const docked = dropModule(DEFAULT_BOARD, "usage", { how: "dock", zone: "right" }, ids);
    expect(tileOf(docked, "usage")).toMatchObject({ x: 9, y: 0, w: 3, h: 12 });
    expect(docked?.tiles).toHaveLength(DEFAULT_BOARD.tiles.length + 1);
    expect(docked && boardProblem(docked)).toBeNull();
    // Along the bottom at its default height, full width.
    const below = dropModule(DEFAULT_BOARD, "usage", { how: "dock", zone: "bottom" }, ids);
    expect(tileOf(below, "usage")).toMatchObject({ x: 0, y: 9, w: 12, h: 3 });
    expect(below && boardProblem(below)).toBeNull();
    // The board it came from is untouched.
    expect(tileOf(DEFAULT_BOARD, "usage")).toBeUndefined();
    expect(dropModule(DEFAULT_BOARD, "files", { how: "dock", zone: "left" }, ids)).toBeNull();

    const freed = removeModule(DEFAULT_BOARD, moduleId(DEFAULT_BOARD, "terminal"));
    if (!freed) throw new Error("expected a board");
    const placed = dropModule(freed, "usage", { how: "place", cell: { x: 4, y: 9 } }, ids);
    expect(tileOf(placed, "usage")).toMatchObject({ x: 4, y: 9 });
    expect(dropModule(DEFAULT_BOARD, "usage", { how: "place", cell: { x: 0, y: 0 } }, ids)).toBe(
      null,
    );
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

  it("snaps a tile to a side at full height and to a corner at half", () => {
    const at = (board: Board | null, kind: string) => {
      const tile = tileOf(board, kind);
      return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
    };
    const projects = tileOf(DEFAULT_BOARD, "projects")?.id ?? "";
    const terminal = tileOf(DEFAULT_BOARD, "terminal")?.id ?? "";

    // Where it already is: nothing changes.
    expect(snapTile(DEFAULT_BOARD, projects, "left")).toEqual(DEFAULT_BOARD);

    // To the other side: the rest gives up the columns the tile left, so sizes stay.
    const right = snapTile(DEFAULT_BOARD, projects, "right");
    expect(at(right, "projects")).toEqual([9, 0, 3, 12]);
    expect(at(right, "chat")).toEqual([0, 0, 5, 8]);
    expect(at(right, "changes")).toEqual([5, 0, 4, 8]);
    expect(at(right, "terminal")).toEqual([0, 8, 9, 4]);

    // A corner on its own side: half the height, and the other half is left empty for a tile.
    const corner = snapTile(DEFAULT_BOARD, projects, "bottom-left");
    expect(at(corner, "projects")).toEqual([0, 6, 3, 6]);
    expect(at(corner, "chat")).toEqual([3, 0, 5, 8]);
    if (!corner) throw new Error("expected a board");
    expect(fits(corner, { x: 0, y: 0, w: 3, h: 6 })).toBe(true);
    // The same for the top corner: the terminal beside it does not creep into the free half.
    const upper = snapTile(DEFAULT_BOARD, projects, "top-left");
    expect(at(upper, "projects")).toEqual([0, 0, 3, 6]);
    expect(at(upper, "terminal")).toEqual([3, 8, 9, 4]);
    expect(upper && fits(upper, { x: 0, y: 6, w: 3, h: 6 })).toBe(true);

    // A second tile dropped in that empty corner takes its width, and the rest grows into the
    // space it left.
    const both = snapTile(corner, terminal, "top-left");
    expect(at(both, "terminal")).toEqual([0, 0, 3, 6]);
    expect(at(both, "chat")).toEqual([3, 0, 5, 12]);
    expect(at(both, "changes")).toEqual([8, 0, 4, 12]);

    // A corner of a column that is taken: the tile there keeps the other half.
    const shared = snapTile(DEFAULT_BOARD, terminal, "bottom-left");
    expect(at(shared, "terminal")).toEqual([0, 6, 3, 6]);
    expect(at(shared, "projects")).toEqual([0, 0, 3, 6]);
    expect(at(shared, "chat")).toEqual([3, 0, 5, 12]);

    // A corner across the board: the rest shifts over and the strip's other half stays empty.
    const across = snapTile(DEFAULT_BOARD, projects, "top-right");
    expect(at(across, "projects")).toEqual([9, 0, 3, 6]);
    expect(at(across, "terminal")).toEqual([0, 8, 9, 4]);
    if (!across) throw new Error("expected a board");
    expect(fits(across, { x: 9, y: 6, w: 3, h: 6 })).toBe(true);

    // A side with no column to spare: the others narrow to their smallest and the tile takes
    // the width that leaves.
    const column = snapTile(DEFAULT_BOARD, terminal, "right");
    expect(at(column, "terminal")).toEqual([9, 0, 3, 12]);
    expect(at(column, "projects")).toEqual([0, 0, 2, 12]);
    expect(at(column, "chat")).toEqual([2, 0, 4, 12]);
    expect(at(column, "changes")).toEqual([6, 0, 3, 12]);

    // The top and bottom edges: full width, and the tile keeps its height.
    const top = snapTile(DEFAULT_BOARD, terminal, "top");
    expect(at(top, "terminal")).toEqual([0, 0, 12, 4]);
    expect(at(top, "projects")).toEqual([0, 4, 3, 8]);
    expect(at(top, "chat")).toEqual([3, 4, 5, 8]);
    expect(at(top, "changes")).toEqual([8, 4, 4, 8]);
    const bottom = snapTile(top ?? DEFAULT_BOARD, terminal, "bottom");
    expect(at(bottom, "terminal")).toEqual([0, 8, 12, 4]);
    expect(at(bottom, "projects")).toEqual([0, 0, 3, 8]);
    expect(at(bottom, "chat")).toEqual([3, 0, 5, 8]);
    // A tall tile takes half the board at most, and the rest keeps at least its smallest height.
    const banner = snapTile(DEFAULT_BOARD, projects, "top");
    expect(at(banner, "projects")).toEqual([0, 0, 12, 6]);
    expect(at(banner, "chat")).toEqual([0, 6, 8, 4]);
    expect(at(banner, "terminal")).toEqual([0, 10, 12, 2]);

    // Every result follows the board rules; with no room at all the snap is refused.
    for (const board of [right, corner, both, shared, across, column, top, bottom, banner]) {
      expect(board && boardProblem(board)).toBeNull();
    }
    const one = (id: string, kind: string, x: number, y: number, w: number, h: number) => ({
      id,
      x,
      y,
      w,
      h,
      modules: [{ id: `m_${id}`, kind }],
      active: 0,
    });
    // The chat and the changes tile are at their narrowest and the files tile can spare two
    // columns, one short of the three a preview needs.
    const tight: Board = {
      version: 1,
      tiles: [
        one("a", "chat", 0, 0, 4, 12),
        one("b", "changes", 4, 0, 3, 12),
        one("c", "preview", 7, 0, 5, 6),
        one("d", "files", 7, 6, 5, 6),
      ],
    };
    expect(boardProblem(tight)).toBeNull();
    expect(snapTile(tight, "c", "left")).toBeNull();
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

  describe("in between two tiles (decision 250)", () => {
    const at = (board: Board | null, kind: string) => {
      const tile = tileOf(board, kind);
      return tile ? [tile.x, tile.y, tile.w, tile.h] : null;
    };
    // The columns layout stacks work (6 rows) over the terminal (4 rows) in columns 9 to 11.
    const stack = { axis: "rows", line: 6, at: 10 } as const;

    it("puts a new module between two stacked tiles, which make room in proportion", () => {
      const next = dropModule(PRESETS.columns, "todo", { how: "insert", seam: stack }, ids);
      // A third of the ten rows; work gives two and the terminal one.
      expect(at(next, "todo")).toEqual([9, 4, 3, 3]);
      expect(at(next, "changes")).toEqual([9, 0, 3, 4]);
      expect(at(next, "terminal")).toEqual([9, 7, 3, 3]);
      expect(at(next, "chat")).toEqual(at(PRESETS.columns, "chat"));
      expect(next && boardProblem(next)).toBeNull();
    });

    it("moves a tile between two stacked tiles, and its old neighbours take its cells", () => {
      const next = insertTile(PRESETS.columns, "t_commands", stack);
      expect(at(next, "commands")).toEqual([9, 4, 3, 3]);
      expect(at(next, "changes")).toEqual([9, 0, 3, 4]);
      expect(at(next, "terminal")).toEqual([9, 7, 3, 3]);
      expect(at(next, "projects")).toEqual([0, 0, 3, 12]);
      expect(next && boardProblem(next)).toBeNull();
    });

    it("opens a new column between two side-by-side tiles", () => {
      const seam = { axis: "columns", line: 3, at: 2 } as const;
      const next = dropModule(DEFAULT_BOARD, "usage", { how: "insert", seam }, ids);
      // The line runs the board's full height, past the chat and the terminal.
      expect(at(next, "usage")).toEqual([2, 0, 2, 12]);
      expect(at(next, "projects")).toEqual([0, 0, 2, 12]);
      expect(at(next, "chat")).toEqual([4, 0, 4, 8]);
      expect(at(next, "terminal")).toEqual([4, 8, 8, 4]);
      expect(at(next, "changes")).toEqual([8, 0, 4, 8]);
      expect(next && boardProblem(next)).toBeNull();
    });

    it("refuses a line a tile runs across, a module already there, and tiles with no room", () => {
      const across = { axis: "rows", line: 4, at: 1 } as const;
      expect(dropModule(DEFAULT_BOARD, "usage", { how: "insert", seam: across }, ids)).toBeNull();
      expect(dropModule(PRESETS.columns, "usage", { how: "insert", seam: stack }, ids)).toBeNull();
      // Between usage and context, each one row: neither can give up a row.
      const thin = { axis: "rows", line: 11, at: 10 } as const;
      expect(dropModule(PRESETS.columns, "todo", { how: "insert", seam: thin }, ids)).toBeNull();
      // A tile is not put between itself and its neighbour.
      expect(insertTile(PRESETS.columns, "t_work", stack)).toBeNull();
    });
  });
});

describe("custom modules on the board (decision 319)", () => {
  const module = {
    id: "mod_0190b3a5-7c1e-7abc-8def-0123456789ab",
    name: "Weather",
    icon: "globe",
    size: { w: 4, h: 5 },
    min: { w: 2, h: 2 },
    page: "a".repeat(64),
    reads: [],
    threadId: null,
    createdAt: 1,
    updatedAt: 1,
  } as unknown as CustomModuleView;
  const kind = customKind(module.id);
  const chatOnly: Board = {
    version: 1,
    tiles: [
      {
        id: "t_chat",
        x: 0,
        y: 0,
        w: 6,
        h: 12,
        modules: [{ id: "m_chat", kind: "chat" }],
        active: 0,
      },
    ],
  };
  const holding = (custom: string): Board => ({
    version: 1,
    tiles: [
      ...chatOnly.tiles,
      { id: "t_c", x: 6, y: 0, w: 4, h: 5, modules: [{ id: "m_c", kind: custom }], active: 0 },
      { id: "t_f", x: 6, y: 5, w: 6, h: 7, modules: [{ id: "m_f", kind: "files" }], active: 0 },
    ],
  });
  beforeEach(() => setCustomModules([module]));
  afterEach(() => setCustomModules([]));

  it("keeps a tile holding a module the server has", () => {
    expect(tileOf(boardOf(holding(kind)), kind)).toBeDefined();
  });

  it("drops only the tile of a module it has not heard of, and keeps the rest of the layout", () => {
    const other = "custom:mod_0190b3a5-7c1e-7abc-8def-0123456789ac";
    const board = boardOf(holding(other));
    expect(board).not.toBe(DEFAULT_BOARD);
    expect(tileOf(board, other)).toBeUndefined();
    expect(tileOf(board, "files")).toMatchObject({ x: 6, y: 5 });
  });

  it("adds a custom module at its own size", () => {
    expect(tileOf(addModule(chatOnly, kind, ids), kind)).toMatchObject({ w: 4, h: 5 });
  });

  it("forgets a board it worked out once the module list changes", () => {
    const saved = holding(kind);
    expect(tileOf(boardOf(saved), kind)).toBeDefined();
    setCustomModules([]);
    expect(tileOf(boardOf(saved), kind)).toBeUndefined();
  });
});
