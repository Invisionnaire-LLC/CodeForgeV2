import type { Board, ProjectId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

const board: Board = {
  version: 1,
  tiles: [
    { id: "t1", x: 0, y: 0, w: 6, h: 12, modules: [{ id: "m1", kind: "chat" }], active: 0 },
    { id: "t2", x: 6, y: 0, w: 6, h: 8, modules: [{ id: "m2", kind: "changes" }], active: 0 },
  ],
};

describe("project board (decision 182)", () => {
  it("saves a board and keeps it", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    expect(h.client({ type: "project.setBoard", payload: { projectId, board } })).toMatchObject({
      status: "accepted",
    });
    expect(h.engine.read.project(projectId)?.board).toEqual(board);
  });

  it("rejects a bad board and changes nothing", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    h.client({ type: "project.setBoard", payload: { projectId, board } });
    const twoChats: Board = {
      version: 1,
      tiles: [
        ...board.tiles,
        { id: "t3", x: 6, y: 8, w: 6, h: 4, modules: [{ id: "m3", kind: "chat" }], active: 0 },
      ],
    };
    expect(
      h.client({ type: "project.setBoard", payload: { projectId, board: twoChats } }),
    ).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });
    expect(h.engine.read.project(projectId)?.board).toEqual(board);
  });

  it("an unchanged board emits nothing", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    h.client({ type: "project.setBoard", payload: { projectId, board } });
    const before = h.events.length;
    expect(h.client({ type: "project.setBoard", payload: { projectId, board } })).toMatchObject({
      status: "accepted",
    });
    expect(h.events.length).toBe(before);
  });

  it("an unknown project is not found", async () => {
    const h = await createHarness();
    const projectId = "prj_01a24900-0000-7000-8000-00000000dead" as ProjectId;
    expect(h.client({ type: "project.setBoard", payload: { projectId, board } })).toMatchObject({
      status: "rejected",
      error: { code: "not_found" },
    });
  });
});
