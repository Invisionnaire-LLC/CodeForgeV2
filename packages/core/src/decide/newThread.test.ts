import type { InstanceId, ProjectId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { type InstanceLookup, NO_THREAD_DEFAULTS, type ThreadDefaults } from "../commands.ts";
import type { ProjectRecord } from "../ports.ts";
import { resolveNewThread } from "./newThread.ts";

const CLAUDE = "ins_claude" as InstanceId;
const CODEX = "ins_codex" as InstanceId;
const OFF = "ins_off" as InstanceId;
const NOW = 1_000_000;

type Entry = NonNullable<ReturnType<InstanceLookup["get"]>>;
const entry = (over: Partial<Entry> = {}): Entry => ({
  available: true,
  enabled: true,
  resume: true,
  steer: true,
  rollback: "none",
  models: ["opus", "sonnet", "gpt"],
  limits: [],
  ...over,
});

function lookup(extra: Record<string, Partial<Entry>> = {}): InstanceLookup {
  const table: Record<string, Entry> = {
    [CLAUDE]: entry(),
    [CODEX]: entry(),
    [OFF]: entry({ enabled: false }),
  };
  for (const [id, over] of Object.entries(extra)) table[id] = entry({ ...table[id], ...over });
  return { get: (id) => table[id] ?? null, defaultId: CLAUDE };
}

const project = (over: Partial<ProjectRecord> = {}): ProjectRecord => ({
  id: "prj_1" as ProjectId,
  name: "p",
  rootPath: "/p",
  rootKey: "/p",
  sortOrder: 0,
  defaultInstanceId: null,
  board: null,
  threadDefaults: null,
  scratch: false,
  createdAt: 0,
  updatedAt: 0,
  removedAt: null,
  ...over,
});

const defaults = (over: Partial<ThreadDefaults> = {}): ThreadDefaults => ({
  ...NO_THREAD_DEFAULTS,
  ...over,
});

type Payload = Omit<Parameters<typeof resolveNewThread>[0]["payload"], "projectId">;
const resolve = (
  payload: Payload,
  opts: { project?: ProjectRecord; defaults?: ThreadDefaults; instances?: InstanceLookup } = {},
) =>
  resolveNewThread({
    payload: { projectId: "prj_1" as ProjectId, ...payload },
    project: opts.project ?? project(),
    defaults: opts.defaults ?? NO_THREAD_DEFAULTS,
    instances: opts.instances ?? lookup(),
    now: NOW,
  });

const opus = { instanceId: CLAUDE, model: "opus", effort: "high" };

describe("resolveNewThread (decision 246)", () => {
  it("with nothing set, it is today's thread: the open thread's account, provider model, supervised, project", () => {
    expect(resolve({ openInstanceId: CODEX })).toEqual({
      instanceId: CODEX,
      modelSelection: { model: null, effort: null, agentMode: null },
      runtimeMode: "supervised",
      startIn: "project",
    });
    expect(resolve({}).instanceId).toBe(CLAUDE);
  });

  it("the server's default model wins over the open thread's account", () => {
    const r = resolve({ openInstanceId: CODEX }, { defaults: defaults({ model: opus }) });
    expect(r.instanceId).toBe(CLAUDE);
    expect(r.modelSelection).toEqual({ model: "opus", effort: "high", agentMode: null });
  });

  it("a project's default account and model win over the server's", () => {
    const r = resolve(
      {},
      {
        project: project({
          defaultInstanceId: CODEX,
          threadDefaults: { model: "gpt", effort: null, runtimeMode: null, startIn: null },
        }),
        defaults: defaults({ model: opus }),
      },
    );
    expect(r.instanceId).toBe(CODEX);
    expect(r.modelSelection.model).toBe("gpt");
  });

  it("an explicit account keeps the default's model only when it is the default's account", () => {
    const d = { defaults: defaults({ model: opus }) };
    expect(resolve({ instanceId: CLAUDE }, d).modelSelection.model).toBe("opus");
    const other = resolve({ instanceId: CODEX }, d);
    expect(other.instanceId).toBe(CODEX);
    expect(other.modelSelection.model).toBeNull();
  });

  it("a default whose account is turned off falls through to the open thread's account", () => {
    const r = resolve(
      { openInstanceId: CODEX },
      { defaults: defaults({ model: { instanceId: OFF, model: "opus", effort: null } }) },
    );
    expect(r.instanceId).toBe(CODEX);
    expect(r.modelSelection.model).toBeNull();
  });

  it("an effort without a model goes to the account's default model (decision 350)", () => {
    const r = resolve({}, { defaults: defaults({ model: { ...opus, model: null } }) });
    expect(r.modelSelection).toEqual({ model: null, effort: "high", agentMode: null });
  });

  it("a model the account's catalog no longer lists is dropped with its effort", () => {
    const r = resolve(
      {},
      { defaults: defaults({ model: { instanceId: CLAUDE, model: "gone", effort: "high" } }) },
    );
    expect(r.modelSelection).toEqual({ model: null, effort: null, agentMode: null });
    // An account whose catalog is unknown keeps it.
    const unknown = resolve(
      {},
      {
        defaults: defaults({ model: { instanceId: CLAUDE, model: "gone", effort: null } }),
        instances: {
          get: (id) => {
            const { models: _unknown, ...rest } = entry();
            return id === CLAUDE ? rest : null;
          },
          defaultId: CLAUDE,
        },
      },
    );
    expect(unknown.modelSelection.model).toBe("gone");
  });

  describe("fallback", () => {
    const limited = (resetAt: number | null) =>
      lookup({ [CLAUDE]: { limits: [{ exceeded: true, resetAt }] } });
    const fallback = { instanceId: CODEX, model: "gpt", effort: null };
    const d = defaults({ model: opus, fallback });

    it("is taken while the default's account is out of usage", () => {
      const r = resolve({}, { defaults: d, instances: limited(NOW + 60_000) });
      expect(r.instanceId).toBe(CODEX);
      expect(r.modelSelection.model).toBe("gpt");
      expect(resolve({}, { defaults: d, instances: limited(null) }).instanceId).toBe(CODEX);
    });

    it("is not taken once the limit has reset", () => {
      expect(resolve({}, { defaults: d, instances: limited(NOW - 1) }).instanceId).toBe(CLAUDE);
    });

    it("is not taken for an account picked on purpose", () => {
      const r = resolve({ instanceId: CLAUDE }, { defaults: d, instances: limited(NOW + 1) });
      expect(r.instanceId).toBe(CLAUDE);
    });

    it("is not taken when its own account is out of usage too", () => {
      const both = lookup({
        [CLAUDE]: { limits: [{ exceeded: true, resetAt: null }] },
        [CODEX]: { limits: [{ exceeded: true, resetAt: null }] },
      });
      expect(resolve({}, { defaults: d, instances: both }).instanceId).toBe(CLAUDE);
    });
  });

  it("the mode is the project's, else the server's, never above the device's ceiling", () => {
    const d = { defaults: defaults({ runtimeMode: "full-access" }) };
    expect(resolve({}, d).runtimeMode).toBe("full-access");
    expect(resolve({ modeCeiling: "auto-edit" }, d).runtimeMode).toBe("auto-edit");
    const p = project({
      threadDefaults: { model: null, effort: null, runtimeMode: "supervised", startIn: null },
    });
    expect(resolve({}, { ...d, project: p }).runtimeMode).toBe("supervised");
  });

  it("the starting folder is the project's, else the server's", () => {
    const d = { defaults: defaults({ startIn: "worktree" }) };
    expect(resolve({}, d).startIn).toBe("worktree");
    const p = project({
      threadDefaults: { model: null, effort: null, runtimeMode: null, startIn: "project" },
    });
    expect(resolve({}, { ...d, project: p }).startIn).toBe("project");
  });
});
