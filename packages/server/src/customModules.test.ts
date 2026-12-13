import {
  type Board,
  type CustomModuleView,
  commandScopes,
  customKind,
  MAX_MODULES,
  MODULE_DATA_LIMIT,
  serviceScopes,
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
    powers: [],
    off: [],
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

describe("a custom module's own data (decision 319)", () => {
  async function setup() {
    const h = await createHarness();
    const module = record(h);
    save(h, module);
    return { h, moduleId: module.id, call: h.services().call };
  }

  it("keeps a value until it is set to null", async () => {
    const { moduleId, call } = await setup();
    expect(await call("module.data.set", { moduleId, key: "note", value: "hi" })).toEqual({
      ok: true,
    });
    await call("module.data.set", { moduleId, key: "count", value: "2" });
    expect(await call("module.data.get", { moduleId })).toEqual({
      data: { note: "hi", count: "2" },
    });
    await call("module.data.set", { moduleId, key: "note", value: null });
    expect(await call("module.data.get", { moduleId })).toEqual({ data: { count: "2" } });
  });

  it("an unknown module has no data", async () => {
    const { h, call } = await setup();
    const moduleId = h.ids.next("module");
    await expect(call("module.data.get", { moduleId })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(call("module.data.set", { moduleId, key: "a", value: "b" })).rejects.toMatchObject(
      { code: "not_found" },
    );
  });

  it("refuses a value that would take the module past its limit, and keeps what it had", async () => {
    const { moduleId, call } = await setup();
    await call("module.data.set", {
      moduleId,
      key: "a",
      value: "x".repeat(MODULE_DATA_LIMIT - 10),
    });
    await expect(
      call("module.data.set", { moduleId, key: "b", value: "x".repeat(20) }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    // Replacing a key counts only its new value.
    await call("module.data.set", { moduleId, key: "a", value: "small" });
    expect(await call("module.data.get", { moduleId })).toEqual({ data: { a: "small" } });
  });

  it("counts a key named like an object's own fields as any other key", async () => {
    const { moduleId, call } = await setup();
    await expect(
      call("module.data.set", { moduleId, key: "__proto__", value: "x".repeat(MODULE_DATA_LIMIT) }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await call("module.data.set", { moduleId, key: "__proto__", value: "small" });
    expect(await call("module.data.get", { moduleId })).toEqual({
      data: { ["__proto__"]: "small" },
    });
  });

  it("reading needs read, writing needs run", () => {
    expect(serviceScopes["module.data.get"]).toBe("read");
    expect(serviceScopes["module.data.set"]).toBe("run");
  });
});

describe("module powers (decision 323)", () => {
  it("switches a power off and on, and the agent saving again keeps it off", async () => {
    const h = await createHarness();
    const module = record(h, { powers: ["feed", "network"] });
    save(h, module);
    const setPower = (power: "feed" | "network", on: boolean) =>
      h.client({ type: "module.setPower", payload: { moduleId: module.id, power, on } });
    expect(setPower("network", false)).toMatchObject({ status: "accepted" });
    expect(h.engine.read.customModule(module.id)?.off).toEqual(["network"]);
    save(h, { ...module, page: "c".repeat(64), off: [] });
    expect(h.engine.read.customModule(module.id)).toMatchObject({
      page: "c".repeat(64),
      powers: ["feed", "network"],
      off: ["network"],
    });
    expect(setPower("network", true)).toMatchObject({ status: "accepted" });
    expect(h.engine.read.customModule(module.id)?.off).toEqual([]);
  });

  it("refuses an unknown module, and switching a power needs admin", async () => {
    const h = await createHarness();
    expect(
      h.client({
        type: "module.setPower",
        payload: { moduleId: h.ids.next("module"), power: "run", on: false },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "not_found" } });
    expect(commandScopes["module.setPower"]).toBe("admin");
    expect(serviceScopes["files.write"]).toBe("files-write");
    expect(serviceScopes["terminal.exec"]).toBe("terminal");
  });

  it("reads a module saved before powers existed as having none", async () => {
    const h = await createHarness();
    const { powers: _p, off: _o, ...old } = record(h);
    save(h, old as CustomModuleView);
    expect(h.engine.read.customModules()[0]).toMatchObject({ powers: [], off: [] });
  });

  it("starts act, write and run off until the user turns them on; a new page needs them again", async () => {
    const h = await createHarness();
    const module = record(h, { powers: ["feed", "act", "write", "run", "network"] });
    const off = () => h.engine.read.customModule(module.id)?.off;
    save(h, module);
    expect(off()).toEqual(["act", "write", "run"]);
    h.client({ type: "module.setPower", payload: { moduleId: module.id, power: "run", on: true } });
    // The same page saved again keeps the grant.
    save(h, module);
    expect(off()).toEqual(["act", "write"]);
    // A new page is new code: the grant was for the old one.
    save(h, { ...module, page: "d".repeat(64) });
    expect(off()).toEqual(["act", "write", "run"]);
    h.client({ type: "module.setPower", payload: { moduleId: module.id, power: "run", on: true } });
    // Dropped and asked for again, it waits for the user once more.
    save(h, { ...module, page: "d".repeat(64), powers: ["feed"] });
    expect(off()).toEqual([]);
    save(h, { ...module, page: "d".repeat(64), powers: ["feed", "run"] });
    expect(off()).toEqual(["run"]);
  });
});
