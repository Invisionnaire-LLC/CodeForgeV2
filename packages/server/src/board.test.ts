import type { Board } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

const board: Board = {
  version: 1,
  tiles: [
    { id: "t1", x: 0, y: 0, w: 6, h: 12, modules: [{ id: "m1", kind: "chat" }], active: 0 },
    { id: "t2", x: 6, y: 0, w: 6, h: 8, modules: [{ id: "m2", kind: "changes" }], active: 0 },
  ],
};

describe("module board (decisions 182, 190)", () => {
  it("saves one board for every thread", async () => {
    const h = await createHarness();
    expect(h.engine.read.board()).toBeNull();
    expect(h.client({ type: "board.set", payload: { board } })).toMatchObject({
      status: "accepted",
    });
    expect(h.engine.read.board()).toEqual(board);
  });

  it("rejects a bad board and changes nothing", async () => {
    const h = await createHarness();
    h.client({ type: "board.set", payload: { board } });
    const twoChats: Board = {
      version: 1,
      tiles: [
        ...board.tiles,
        { id: "t3", x: 6, y: 8, w: 6, h: 4, modules: [{ id: "m3", kind: "chat" }], active: 0 },
      ],
    };
    expect(h.client({ type: "board.set", payload: { board: twoChats } })).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
    expect(h.engine.read.board()).toEqual(board);
  });

  it("an unchanged board emits nothing", async () => {
    const h = await createHarness();
    h.client({ type: "board.set", payload: { board } });
    const before = h.events.length;
    expect(h.client({ type: "board.set", payload: { board } })).toMatchObject({
      status: "accepted",
    });
    expect(h.events.length).toBe(before);
  });
});
