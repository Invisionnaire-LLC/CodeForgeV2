import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type ProjectActionId,
  type ProjectId,
  type TerminalId,
  type TerminalView,
  THEME_TOKENS,
  type ThemeTokens,
  type ThreadId,
} from "@codeforge/contracts";
import { noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { actionsFor, createActionRunner, readFileCommands } from "./actions.ts";
import type { TerminalManager } from "./services/terminals.ts";
import { createHarness } from "./testing/harness.ts";

type Harness = Awaited<ReturnType<typeof createHarness>>;

function fakeTerminals() {
  const views: TerminalView[] = [];
  const opened: {
    cwd: string;
    title: string | undefined;
    env: Record<string, string | undefined>;
  }[] = [];
  const typed: [TerminalId, string][] = [];
  let n = 0;
  const manager = {
    open(input: Parameters<TerminalManager["open"]>[0]) {
      n += 1;
      const view: TerminalView = {
        id: `trm_00000000-0000-7000-8000-00000000000${n}` as TerminalId,
        threadId: input.threadId,
        title: input.title ?? "",
        running: true,
        exitCode: null,
      };
      views.push(view);
      opened.push({ cwd: input.cwd, title: input.title, env: input.env ?? {} });
      return view;
    },
    input: (id: TerminalId, data: string) => typed.push([id, data]),
    list: (threadId: ThreadId) => views.filter((v) => v.threadId === threadId),
  } as unknown as TerminalManager;
  return { manager, views, opened, typed };
}

function create(h: Harness, projectId: ProjectId | null, label: string, extra: object = {}) {
  const result = h.client({
    type: "projectAction.create",
    payload: { projectId, label, command: `echo ${label}`, ...extra },
  });
  if (result.status !== "accepted") throw new Error(`create: ${result.error.code}`);
  return result.createdIds[0] as ProjectActionId;
}

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-actions-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("project actions (S38, 03)", () => {
  it("lists global actions first, keeps each list's order, and refuses a stale reorder", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const lint = create(h, null, "lint");
    const dev = create(h, projectId, "dev server");
    const test = create(h, projectId, "test");
    expect(actionsFor(h.store, projectId).map((a) => a.label)).toEqual([
      "lint",
      "dev server",
      "test",
    ]);

    expect(
      h.client({
        type: "projectAction.reorder",
        payload: { projectId, orderedActionIds: [test, dev] },
      }).status,
    ).toBe("accepted");
    expect(actionsFor(h.store, projectId).map((a) => a.label)).toEqual([
      "lint",
      "test",
      "dev server",
    ]);
    // A list that is not exactly the current one is stale.
    expect(
      h.client({ type: "projectAction.reorder", payload: { projectId, orderedActionIds: [dev] } }),
    ).toMatchObject({ status: "rejected", error: { code: "stale_order" } });
    expect(
      h.client({
        type: "projectAction.reorder",
        payload: { projectId, orderedActionIds: [lint, dev] },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "stale_order" } });

    h.client({
      type: "projectAction.update",
      payload: { actionId: dev, label: "dev", icon: "debug" },
    });
    expect(h.store.read.projectAction(dev)).toMatchObject({ label: "dev", icon: "debug" });
    h.client({ type: "projectAction.delete", payload: { actionId: lint } });
    expect(h.store.shellSnapshot().actions.map((a) => a.label)).toEqual(["test", "dev"]);
  });

  it("runs in a terminal of the thread's folder with the project root set, and stops from any client", async () => {
    const h = await createHarness();
    const projectId = await h.project(dir);
    const threadId = await h.thread(projectId);
    const dev = create(h, projectId, "dev server");
    const terminals = fakeTerminals();
    const runner = createActionRunner({
      store: h.store,
      terminals: terminals.manager,
      logger: noopLogger,
      env: {},
    });

    const { terminalId } = runner.run(threadId, dev);
    expect(terminals.opened).toEqual([
      { cwd: dir, title: "dev server", env: { CODEFORGE_PROJECT_ROOT: dir } },
    ]);
    expect(terminals.typed).toEqual([[terminalId, "echo dev server\r"]]);
    expect(runner.status(threadId)).toEqual({ running: { [dev]: terminalId } });
    // Running again reuses its terminal; stop interrupts it.
    runner.run(threadId, dev);
    expect(terminals.opened).toHaveLength(1);
    runner.stop(threadId, dev);
    expect(terminals.typed.at(-1)).toEqual([terminalId, "\x03"]);
    // Once that terminal is gone, the next run opens a new one.
    (terminals.views[0] as TerminalView).running = false;
    expect(runner.status(threadId)).toEqual({ running: {} });
    runner.run(threadId, dev);
    expect(terminals.opened).toHaveLength(2);

    // Another project's action is refused.
    const other = await h.project("/work/other");
    const foreign = create(h, other, "foreign");
    expect(() => runner.run(threadId, foreign)).toThrow(
      expect.objectContaining({ code: "not_found" }),
    );
  });

  it("runs setup and on-settle actions by themselves, the project's own over global ones", async () => {
    const h = await createHarness();
    const projectId = await h.project(dir);
    const threadId = await h.thread(projectId);
    create(h, null, "global setup", { runOnWorktreeCreate: true });
    create(h, null, "global settle", { runOnSettle: true });
    create(h, projectId, "install", { runOnWorktreeCreate: true });
    const server = create(h, projectId, "server", { stopOnSettle: true });
    const terminals = fakeTerminals();
    const runner = createActionRunner({
      store: h.store,
      terminals: terminals.manager,
      logger: noopLogger,
      env: {},
    });

    runner.worktreeReady(threadId);
    expect(terminals.opened.map((o) => o.title)).toEqual(["install"]);
    const { terminalId } = runner.run(threadId, server);
    runner.runSettled(threadId);
    expect(terminals.typed).toContainEqual([terminalId, "\x03"]);
    expect(terminals.opened.map((o) => o.title)).toEqual(["install", "server", "global settle"]);
  });

  it("reads codeforge.json commands in either form and imports one", async () => {
    await writeFile(
      path.join(dir, "codeforge.json"),
      JSON.stringify({
        commands: [{ name: "test", command: "pnpm test", icon: "test" }, { name: 3 }],
      }),
    );
    expect(await readFileCommands(dir)).toEqual({
      commands: [{ name: "test", command: "pnpm test", icon: "test" }],
      problem: null,
    });
    await writeFile(
      path.join(dir, "codeforge.json"),
      JSON.stringify({ commands: { dev: "pnpm dev" } }),
    );
    expect((await readFileCommands(dir)).commands).toEqual([
      { name: "dev", command: "pnpm dev", icon: null },
    ]);
    await writeFile(path.join(dir, "codeforge.json"), "{ nope");
    expect((await readFileCommands(dir)).problem).toBe("codeforge.json is not valid JSON.");

    await writeFile(
      path.join(dir, "codeforge.json"),
      JSON.stringify({ commands: { dev: "pnpm dev" } }),
    );
    const h = await createHarness();
    const projectId = await h.project(dir);
    const services = h.services();
    const { actionId } = (await services.call("projectAction.import", {
      projectId,
      name: "dev",
    })) as {
      actionId: ProjectActionId;
    };
    expect(h.store.read.projectAction(actionId)).toMatchObject({
      label: "dev",
      command: "pnpm dev",
      projectId,
    });
    await expect(
      services.call("projectAction.import", { projectId, name: "nope" }),
    ).rejects.toMatchObject({
      code: "not_found",
    });
  });
});

describe("themes (10, S70)", () => {
  it("installs for every client, replaces by id, and uninstalls", async () => {
    const h = await createHarness();
    const theme = {
      id: "night-owl",
      name: "Night Owl",
      light: null,
      dark: Object.fromEntries(THEME_TOKENS.map((token) => [token, "#011627"])) as ThemeTokens,
      customCss: "",
      source: "vscode" as const,
    };
    expect(h.client({ type: "theme.install", payload: { theme } }).status).toBe("accepted");
    expect(h.store.shellSnapshot().themes.map((t) => t.name)).toEqual(["Night Owl"]);
    h.client({ type: "theme.install", payload: { theme: { ...theme, name: "Night Owl 2" } } });
    expect(h.store.shellSnapshot().themes.map((t) => t.name)).toEqual(["Night Owl 2"]);
    expect(
      h.client({
        type: "theme.install",
        payload: { theme: { ...theme, id: "empty", dark: null } },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });
    // A built-in theme's id stays the built-in one's (decision 368).
    expect(
      h.client({ type: "theme.install", payload: { theme: { ...theme, id: "cyber" } } }),
    ).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });
    h.client({ type: "theme.uninstall", payload: { themeId: "night-owl" } });
    expect(h.store.shellSnapshot().themes).toEqual([]);
    expect(h.client({ type: "theme.uninstall", payload: { themeId: "night-owl" } })).toMatchObject({
      status: "rejected",
      error: { code: "not_found" },
    });
  });
});
