import {
  type Board,
  type CustomModuleView,
  commandScopes,
  customKind,
  MAX_MODULES,
} from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;

function record(h: Harness, overrides: Partial<CustomModuleView> = {}): CustomModuleView {
  return {
    id: h.ids.next("module"),
    name: "Weather",
    icon: "globe",
    size: { w: 3, h: 6 },
    min: { w: 2, h: 2 },
    page: "a".repeat(64),
    reads: [],
    threadId: null,
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const save = (h: Harness, module: CustomModuleView) =>
  h.submit({ type: "module.save", payload: { module } });

function boardWith(kind: string): Board {
  return {
    version: 1,
    tiles: [
      { id: "t1", x: 0, y: 0, w: 6, h: 12, modules: [{ id: "m1", kind: "chat" }], active: 0 },
      {
        id: "t2",
        x: 6,
        y: 0,
        w: 6,
        h: 8,
        modules: [
          { id: "m2", kind: "changes" },
          { id: "m3", kind },
        ],
        active: 1,
      },
    ],
  };
}

describe("custom modules (decision 319)", () => {
  it("keeps a saved module, and a second save replaces it but keeps when it was made", async () => {
    const h = await createHarness();
    const module = record(h);
    expect(save(h, module)).toMatchObject({ status: "accepted" });
    expect(h.engine.read.customModules()).toEqual([module]);
    const again = { ...module, page: "b".repeat(64), createdAt: 50, updatedAt: 99 };
    expect(save(h, again)).toMatchObject({ status: "accepted" });
    expect(h.engine.read.customModule(module.id)).toEqual({ ...again, createdAt: 1 });
  });

  it(`keeps at most ${MAX_MODULES} modules`, async () => {
    const h = await createHarness();
    for (let i = 0; i < MAX_MODULES; i++) save(h, record(h, { name: `m${i}` }));
    expect(save(h, record(h))).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
  });

  it("lets a board hold a module once the module exists", async () => {
    const h = await createHarness();
    const module = record(h);
    const board = boardWith(customKind(module.id));
    expect(h.client({ type: "board.set", payload: { board } })).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
    save(h, module);
    expect(h.client({ type: "board.set", payload: { board } })).toMatchObject({
      status: "accepted",
    });
  });

  it("deleting a module takes it off the board and drops its data", async () => {
    const h = await createHarness();
    const module = record(h);
    save(h, module);
    h.client({ type: "board.set", payload: { board: boardWith(customKind(module.id)) } });
    h.sqlite
      .prepare("INSERT INTO module_data (module_id, key, value) VALUES (?, 'note', 'hi')")
      .run(module.id);
    const before = h.events.length;
    expect(h.client({ type: "module.remove", payload: { moduleId: module.id } })).toMatchObject({
      status: "accepted",
    });
    expect(h.events.slice(before).map((e) => e.type)).toEqual(["module.removed", "board.changed"]);
    const tile = h.engine.read.board()?.tiles[1];
    expect(tile?.modules.map((m) => m.kind)).toEqual(["changes"]);
    expect(tile?.active).toBe(0);
    expect(h.count("module_data")).toBe(0);
    expect(h.engine.read.customModules()).toEqual([]);
  });

  it("renames a module", async () => {
    const h = await createHarness();
    const module = record(h);
    save(h, module);
    expect(
      h.client({ type: "module.rename", payload: { moduleId: module.id, name: " Sky " } }),
    ).toMatchObject({ status: "accepted" });
    expect(h.engine.read.customModule(module.id)?.name).toBe("Sky");
  });

  it("an unknown module cannot be renamed or deleted", async () => {
    const h = await createHarness();
    const moduleId = h.ids.next("module");
    for (const result of [
      h.client({ type: "module.remove", payload: { moduleId } }),
      h.client({ type: "module.rename", payload: { moduleId, name: "x" } }),
    ]) {
      expect(result).toMatchObject({ status: "rejected", error: { code: "not_found" } });
    }
  });

  it("deleting needs admin, renaming needs run", () => {
    expect(commandScopes["module.remove"]).toBe("admin");
    expect(commandScopes["module.rename"]).toBe("run");
  });

  it("the shell snapshot carries the modules", async () => {
    const h = await createHarness();
    const module = record(h);
    save(h, module);
    expect(h.store.shellSnapshot().modules).toEqual([module]);
  });
});
