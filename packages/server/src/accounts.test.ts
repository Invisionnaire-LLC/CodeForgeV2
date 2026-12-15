import {
  AccountMark,
  type InstanceId,
  InstanceUpdate,
  type InstanceView,
  type ProjectId,
  type ThreadId,
} from "@codeforge/contracts";
import { createReplayAdapter, REPLAY_INSTANCE_ID } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { createAccountEnv } from "./accountEnv.ts";
import { GatewayModelsError } from "./gatewayModels.ts";
import { createHarness } from "./testing/harness.ts";

const OTHER = "ins_01a24900-0000-7000-8000-000000000009" as InstanceId;
const SAME_HOME = "ins_01a24900-0000-7000-8000-00000000000a" as InstanceId;

const catalog: NonNullable<InstanceView["catalog"]> = {
  source: "bundled",
  updatedAt: 1,
  agentModes: [],
  defaultAgentMode: null,
  models: [
    {
      id: "model-a",
      label: "Model A",
      isDefault: true,
      efforts: ["low", "high"],
      defaultEffort: "low",
    },
    { id: "model-b", label: "Model B", isDefault: false, efforts: [], defaultEffort: null },
  ],
};

const account = (id: InstanceId, overrides: Partial<InstanceView> = {}): InstanceView => ({
  id,
  kind: "replay",
  label: "Other",
  enabled: true,
  available: true,
  homeDir: "/homes/other",
  authState: "ok",
  identity: null,
  cliVersion: null,
  catalog: null,
  capabilities: {
    resume: true,
    steer: true,
    rollback: "conversation",
    runtimeModes: ["supervised"],
    liveModelChange: true,
    usage: true,
    attachments: { images: true, files: true },
    rollbackPastCompaction: false,
    oneShot: false,
  },
  sortOrder: 5,
  limits: [],
  binaryPath: null,
  envAllowlist: null,
  launchArgs: null,
  accentColor: null,
  mark: null,
  connectors: [],
  connectorsOff: { all: false, names: [] },
  localMcp: [],
  localMcpOn: [],
  customModels: [],
  gateway: null,
  hiddenModels: [],
  logo: null,
  ...overrides,
});

const threadOf = (h: Awaited<ReturnType<typeof createHarness>>, id: ThreadId) => {
  const t = h.store.read.thread(id);
  if (!t) throw new Error("no thread");
  return t;
};

/** The text of the last user turn the provider actually received. */
const lastPrompt = (h: Awaited<ReturnType<typeof createHarness>>, threadId: ThreadId) => {
  const row = h.sqlite
    .prepare(
      "SELECT payload FROM items WHERE thread_id = ? AND kind = 'assistant-text' ORDER BY sequence DESC LIMIT 1",
    )
    .get(threadId);
  return (JSON.parse(String(row?.payload)) as { text: string }).text;
};

describe("model selection", () => {
  it("accepts a model the account offers, refuses unknown ones and the literal 'default'", async () => {
    const h = await createHarness({ catalog });
    const threadId = await h.thread(await h.project());
    const set = (model: string | null, effort: string | null = null) =>
      h.client({
        type: "thread.setModel",
        payload: { threadId, modelSelection: { model, effort } },
      });
    expect(set("model-a", "high").status).toBe("accepted");
    expect(threadOf(h, threadId).modelSelection).toEqual({
      model: "model-a",
      effort: "high",
      agentMode: null,
    });
    expect(set("model-z")).toMatchObject({ status: "rejected", error: { code: "model_unknown" } });
    expect(set("Default")).toMatchObject({ status: "rejected", error: { code: "model_unknown" } });
    expect(set("model-b", "high")).toMatchObject({
      status: "rejected",
      error: { code: "model_unknown" },
    });
    expect(set(null).status).toBe("accepted");
    // With no model chosen the effort is the default model's (decision 350).
    expect(set(null, "high").status).toBe("accepted");
    expect(threadOf(h, threadId).modelSelection).toMatchObject({ model: null, effort: "high" });
    expect(set(null, "max")).toMatchObject({
      status: "rejected",
      error: { code: "model_unknown" },
    });
  });

  it("passes on only an agent mode the account offers, and keeps it across accounts that offer it", async () => {
    const modes = {
      ...catalog,
      agentModes: [
        { id: "default", label: "Manual", description: "" },
        { id: "plan", label: "Plan", description: "" },
      ],
      defaultAgentMode: "default",
    };
    const h = await createHarness({
      catalog: modes,
      extraInstances: [account(OTHER, { catalog: { ...modes, agentModes: [] } })],
    });
    const threadId = await h.thread(await h.project());
    const set = (agentMode: string | null) =>
      h.client({
        type: "thread.setModel",
        payload: { threadId, modelSelection: { model: null, effort: null, agentMode } },
      });
    expect(set("no-such-mode")).toMatchObject({
      status: "rejected",
      error: { code: "model_unknown" },
    });
    // An agent's mode id is its own: "default" here is a real mode, not a label.
    expect(set("default").status).toBe("accepted");
    expect(set("plan").status).toBe("accepted");
    expect(threadOf(h, threadId).modelSelection.agentMode).toBe("plan");
    // An account without that mode drops it rather than carry it over.
    h.client({ type: "thread.setInstance", payload: { threadId, instanceId: OTHER } });
    expect(threadOf(h, threadId).modelSelection.agentMode).toBeNull();
  });
});

describe("S43 — hidden capability", () => {
  it("refuses modes the account cannot enforce; a stored mode it no longer offers runs as supervised", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    expect(
      h.client({
        type: "thread.setRuntimeMode",
        payload: { threadId, runtimeMode: "full-access" },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "mode_unsupported" } });
    // A mode stored earlier (say, before the account lost it) is never used as is.
    h.sqlite.prepare("UPDATE threads SET runtime_mode = 'full-access' WHERE id = ?").run(threadId);
    h.send(threadId, "hello");
    await h.settle();
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    expect(h.sessions.openMode(REPLAY_INSTANCE_ID, threadId)).toBe("supervised");
  });
});

describe("S42 — switch a thread's account", () => {
  it("is blocked while a run is active, and hands context over to an account with another home", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER)] });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await h.advance(300);
    expect(
      h.client({ type: "thread.setInstance", payload: { threadId, instanceId: OTHER } }),
    ).toMatchObject({ status: "rejected", error: { code: "thread_busy" } });
    h.client({
      type: "run.interrupt",
      payload: { threadId, runId: h.store.read.lastRun(threadId)?.id as never },
    });
    await h.settle();
    h.send(threadId, "remember the word ORANGE");
    await h.settle();

    expect(
      h.client({ type: "thread.setInstance", payload: { threadId, instanceId: OTHER } }).status,
    ).toBe("accepted");
    expect(threadOf(h, threadId)).toMatchObject({
      instanceId: OTHER,
      handoffPending: true,
      context: null,
    });
    h.send(threadId, "what was the word?");
    await h.settle();
    // A fresh conversation whose first message carries the summary of the thread.
    const reply = lastPrompt(h, threadId);
    expect(reply).toContain("continues an earlier one held with another account");
    expect(reply).toContain("remember the word ORANGE");
    expect(threadOf(h, threadId).handoffPending).toBe(false);
  });

  it("continues the native conversation between accounts that share one history store", async () => {
    const h = await createHarness({
      extraInstances: [account(SAME_HOME, { homeDir: null })],
    });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "first message");
    await h.settle();
    const native = h.store.read.nativeSession(threadId, REPLAY_INSTANCE_ID);
    h.client({ type: "thread.setInstance", payload: { threadId, instanceId: SAME_HOME } });
    expect(threadOf(h, threadId).handoffPending).toBe(false);
    expect(h.store.read.nativeSession(threadId, SAME_HOME)).toBe(native);
    h.send(threadId, "/recall");
    await h.settle();
    expect(lastPrompt(h, threadId)).toContain("first message");
  });

  it("takes only a speed the model offers, and keeps it on an account that has it (decision 331)", async () => {
    const speeds = [{ id: "priority", label: "Fast", description: "" }];
    const quick = {
      ...catalog,
      models: catalog.models.map((m) => (m.id === "model-a" ? { ...m, speeds } : m)),
    };
    const h = await createHarness({
      catalog: quick,
      extraInstances: [account(OTHER, { catalog: quick })],
    });
    const threadId = await h.thread(await h.project());
    const set = (model: string | null, speed: string | null) =>
      h.client({
        type: "thread.setModel",
        payload: { threadId, modelSelection: { model, effort: null, speed } },
      }).status;
    const speed = () => threadOf(h, threadId).modelSelection.speed;
    expect(set("model-a", "ultrafast")).toBe("rejected");
    expect(set("model-b", "standard")).toBe("rejected"); // no other speed, so nothing to choose
    expect(set("model-a", "priority")).toBe("accepted");
    expect(speed()).toBe("priority");
    // With no model named, the account's default model decides.
    expect(set(null, "standard")).toBe("accepted");
    h.client({ type: "thread.setInstance", payload: { threadId, instanceId: OTHER } });
    expect(speed()).toBe("standard");
    expect(set(null, null)).toBe("accepted");
    expect(speed()).toBeUndefined();
  });

  it("an account's speed stands in for a thread without one, where the model has it (decision 332)", async () => {
    const speeds = [{ id: "priority", label: "Fast", description: "" }];
    const asked: (string | null | undefined)[] = [];
    const h = await createHarness({
      catalog: {
        ...catalog,
        models: catalog.models.map((m) => (m.id === "model-a" ? { ...m, speeds } : m)),
      },
      adapter: (scheduler) => {
        const replay = createReplayAdapter({ scheduler, clock: scheduler.clock });
        return {
          ...replay,
          async openSession(options) {
            const session = await replay.openSession(options);
            const startTurn = session.startTurn.bind(session);
            return Object.assign(session, {
              startTurn: (input: Parameters<typeof startTurn>[0]) => {
                asked.push(input.modelSelection?.speed);
                return startTurn(input);
              },
            });
          },
        };
      },
    });
    const threadId = await h.thread(await h.project());
    const account = (speed: string | null) =>
      h.client({ type: "instance.update", payload: { instanceId: REPLAY_INSTANCE_ID, speed } })
        .status;
    const thread = (model: string | null, speed: string | null) =>
      h.client({
        type: "thread.setModel",
        payload: { threadId, modelSelection: { model, effort: null, speed } },
      });
    const turn = async () => {
      h.send(threadId, "hi");
      await h.advance(60_000);
    };
    await turn();
    expect(account("ultrafast")).toBe("rejected");
    expect(account("standard")).toBe("accepted");
    expect(h.store.read.instance(REPLAY_INSTANCE_ID)?.speed).toBe("standard");
    await turn(); // a thread already open follows it too
    thread(null, "priority");
    await turn();
    thread("model-b", null);
    await turn();
    thread(null, null);
    expect(account(null)).toBe("accepted");
    await turn();
    expect(asked).toEqual([null, "standard", "priority", null, null]);
  });

  it("keeps a model the new account offers, otherwise falls back to its default", async () => {
    const h = await createHarness({
      catalog,
      extraInstances: [
        account(OTHER, { catalog: { ...catalog, models: [catalog.models[1] as never] } }),
      ],
    });
    const threadId = await h.thread(await h.project());
    h.client({
      type: "thread.setModel",
      payload: { threadId, modelSelection: { model: "model-a", effort: null } },
    });
    h.client({ type: "thread.setInstance", payload: { threadId, instanceId: OTHER } });
    expect(threadOf(h, threadId).modelSelection).toEqual({
      model: null,
      effort: null,
      agentMode: null,
    });
  });
});

describe("accounts", () => {
  it("adds, renames, disables and removes an account; removal waits until no thread uses it", async () => {
    const h = await createHarness();
    const added = h.client({
      type: "instance.add",
      payload: { kind: "codex", label: "Codex Work", homeDir: "/home/sam/.codex-work" },
    });
    expect(added.status).toBe("accepted");
    const id = (added.status === "accepted" ? added.createdIds[0] : "") as InstanceId;
    expect(h.store.read.instance(id)).toMatchObject({
      kind: "codex",
      homeDir: "/home/sam/.codex-work",
    });
    expect(h.client({ type: "instance.add", payload: { kind: "acme", label: "x" } })).toMatchObject(
      { status: "rejected", error: { code: "kind_unknown" } },
    );
    h.client({
      type: "instance.update",
      payload: { instanceId: id, label: "Codex (work)", homeDir: "/home/sam/.codex-w" },
    });
    expect(h.store.read.instance(id)).toMatchObject({
      label: "Codex (work)",
      homeDir: "/home/sam/.codex-w",
    });
    h.client({ type: "instance.setEnabled", payload: { instanceId: id, enabled: false } });
    expect(h.store.read.instance(id)?.enabled).toBe(false);

    // Bound threads block removal; the replay account cannot be removed.
    h.sqlite
      .prepare("UPDATE provider_instances SET available = 1, enabled = 1 WHERE id = ?")
      .run(id);
    const threadId = await h.thread(await h.project());
    h.client({ type: "thread.setInstance", payload: { threadId, instanceId: id } });
    expect(h.client({ type: "instance.remove", payload: { instanceId: id } })).toMatchObject({
      status: "rejected",
      error: { code: "instance_in_use" },
    });
    h.client({ type: "thread.delete", payload: { threadId } });
    expect(h.client({ type: "instance.remove", payload: { instanceId: id } }).status).toBe(
      "accepted",
    );
    expect(h.store.read.instance(id)).toBeNull();
    expect(
      h.client({ type: "instance.remove", payload: { instanceId: REPLAY_INSTANCE_ID } }).status,
    ).toBe("rejected");
  });

  it("feeds the thread's context meter from provider usage reports", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hello");
    await h.settle();
    const context = threadOf(h, threadId).context;
    expect(context?.limit).toBe(200_000);
    expect(context?.used).toBeGreaterThan(0);
  });
});

describe("project default account (05)", () => {
  it("new threads without a chosen account use the project's default while it is usable", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER)] });
    const projectId = await h.project();
    expect(
      h.client({
        type: "project.setDefaultInstance",
        payload: {
          projectId,
          instanceId: "ins_01a24900-0000-7000-8000-00000000dead" as InstanceId,
        },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "not_found" } });
    h.client({ type: "project.setDefaultInstance", payload: { projectId, instanceId: OTHER } });
    expect(h.engine.read.project(projectId)?.defaultInstanceId).toBe(OTHER);
    expect(threadOf(h, await h.thread(projectId)).instanceId).toBe(OTHER);
    // A client's explicit choice still wins.
    const chosen = h.client({
      type: "thread.create",
      payload: { projectId, instanceId: REPLAY_INSTANCE_ID },
    });
    expect(
      threadOf(h, (chosen.status === "accepted" ? chosen.createdIds[0] : "") as ThreadId)
        .instanceId,
    ).toBe(REPLAY_INSTANCE_ID);
    // Turned off, the default no longer applies.
    h.client({ type: "instance.setEnabled", payload: { instanceId: OTHER, enabled: false } });
    expect(threadOf(h, await h.thread(projectId)).instanceId).toBe(REPLAY_INSTANCE_ID);
    h.client({ type: "project.setDefaultInstance", payload: { projectId, instanceId: null } });
    expect(h.engine.read.project(projectId)?.defaultInstanceId).toBeNull();
  });
});

describe("account marks and names (decision 251)", () => {
  const IMAGE = `${"a".repeat(64)}.png`;

  it("keeps an account's mark, changes it, clears it, and outlives a restart", async () => {
    const h = await createHarness();
    const added = h.client({
      type: "instance.add",
      payload: {
        kind: "codex",
        label: "Codex Work",
        homeDir: "/home/sam/.codex-work",
        mark: { kind: "letters", text: "WK" },
      },
    });
    const id = (added.status === "accepted" ? added.createdIds[0] : "") as InstanceId;
    expect(h.store.read.instance(id)?.mark).toEqual({ kind: "letters", text: "WK" });
    for (const mark of [
      { kind: "emoji", text: "💼" },
      { kind: "icon", name: "briefcase" },
      { kind: "image", file: IMAGE },
    ] as const) {
      expect(h.client({ type: "instance.update", payload: { instanceId: id, mark } }).status).toBe(
        "accepted",
      );
      expect(h.store.read.instance(id)?.mark).toEqual(mark);
    }
    await h.crashAndRestart();
    expect(h.store.read.instance(id)?.mark).toEqual({ kind: "image", file: IMAGE });
    h.client({ type: "instance.update", payload: { instanceId: id, mark: null } });
    expect(h.store.read.instance(id)?.mark).toBeNull();
  });

  it("refuses a mark that is not one or two letters, one emoji, a known icon or a stored image", () => {
    for (const mark of [
      { kind: "letters", text: "WRK" },
      { kind: "letters", text: "<b" },
      { kind: "emoji", text: "ab" },
      { kind: "emoji", text: "💼🏠" },
      { kind: "icon", name: "skull-and-bones" },
      { kind: "image", file: "../codeforge.db" },
      { kind: "image", file: `${"a".repeat(64)}.svg` },
    ]) {
      expect(AccountMark.safeParse(mark).success, JSON.stringify(mark)).toBe(false);
    }
    for (const mark of [
      { kind: "letters", text: "é" },
      { kind: "emoji", text: "👩🏽‍💻" },
      { kind: "emoji", text: "🇵🇷" },
    ]) {
      expect(AccountMark.safeParse(mark).success, JSON.stringify(mark)).toBe(true);
    }
  });

  it("never puts two accounts of one provider on one folder (decision 263)", async () => {
    const h = await createHarness();
    const work = h.client({
      type: "instance.add",
      payload: { kind: "claude", label: "Claude Work", homeDir: "/home/sam/.claude-work" },
    });
    expect(work.status).toBe("accepted");
    const taken = { status: "rejected", error: { code: "account_home_taken" } };
    // The same folder in other letters, or with a trailing slash.
    expect(
      h.client({
        type: "instance.add",
        payload: { kind: "claude", label: "Claude Two", homeDir: "/home/sam/.Claude-Work/" },
      }),
    ).toMatchObject(taken);
    // No folder is the CLI's default: one account may use it, a second may not.
    expect(
      h.client({ type: "instance.add", payload: { kind: "claude", label: "Claude Code" } }).status,
    ).toBe("accepted");
    expect(
      h.client({ type: "instance.add", payload: { kind: "claude", label: "Claude Three" } }),
    ).toMatchObject(taken);
    // Another provider may use a folder of that name.
    expect(
      h.client({
        type: "instance.add",
        payload: { kind: "codex", label: "Codex Work", homeDir: "/home/sam/.claude-work" },
      }).status,
    ).toBe("accepted");
    // Editing an account cannot point it at another's folder, or at the default.
    const id = (work.status === "accepted" ? work.createdIds[0] : "") as InstanceId;
    const personal = h.client({
      type: "instance.add",
      payload: { kind: "claude", label: "Claude Personal", homeDir: "/home/sam/.claude-p" },
    });
    const other = (personal.status === "accepted" ? personal.createdIds[0] : "") as InstanceId;
    expect(
      h.client({
        type: "instance.update",
        payload: { instanceId: other, homeDir: "/home/sam/.claude-work" },
      }),
    ).toMatchObject(taken);
    expect(
      h.client({ type: "instance.update", payload: { instanceId: other, homeDir: "" } }),
    ).toMatchObject(taken);
    // Its own folder is still its own.
    expect(
      h.client({
        type: "instance.update",
        payload: { instanceId: id, homeDir: "/home/sam/.claude-work" },
      }).status,
    ).toBe("accepted");
  });

  it("gives two accounts of one provider different names", async () => {
    const h = await createHarness();
    const work = h.client({
      type: "instance.add",
      payload: { kind: "codex", label: "Codex Work", homeDir: "/home/sam/.codex-work" },
    });
    expect(work.status).toBe("accepted");
    expect(
      h.client({
        type: "instance.add",
        payload: { kind: "codex", label: " codex work ", homeDir: "/home/sam/.codex-w2" },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "account_name_taken" } });
    const personal = h.client({
      type: "instance.add",
      payload: { kind: "codex", label: "Codex Personal", homeDir: "/home/sam/.codex-p" },
    });
    const id = (personal.status === "accepted" ? personal.createdIds[0] : "") as InstanceId;
    expect(
      h.client({ type: "instance.update", payload: { instanceId: id, label: "Codex Work" } }),
    ).toMatchObject({ status: "rejected", error: { code: "account_name_taken" } });
    // Its own name, in other letters, is still its own.
    expect(
      h.client({ type: "instance.update", payload: { instanceId: id, label: "CODEX PERSONAL" } })
        .status,
    ).toBe("accepted");
  });
});

describe("connectors (decision 272)", () => {
  const gmail = { name: "claude.ai Gmail", status: "connected" } as const;
  const slack = { name: "claude.ai Slack", status: "needs-auth" } as const;

  it("stores what a session reports, once", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    h.submit({
      type: "instance.connectors",
      payload: { instanceId: OTHER, connectors: [slack, gmail] },
    });
    // Kept sorted by name.
    expect(h.store.read.instance(OTHER)?.connectors).toEqual([gmail, slack]);
    const before = h.count("events");
    h.submit({
      type: "instance.connectors",
      payload: { instanceId: OTHER, connectors: [gmail, slack] },
    });
    // The same list in another order writes nothing.
    expect(h.count("events")).toBe(before);
  });

  it("turns one connector off and on, and all of them", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const set = (payload: object) =>
      h.client({ type: "instance.setConnectors", payload: { instanceId: OTHER, ...payload } });
    set({ connector: { name: "claude.ai Gmail", off: true } });
    set({ connector: { name: "claude.ai Gmail", off: true } });
    expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({
      all: false,
      names: ["claude.ai Gmail"],
    });
    set({ all: true });
    expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({
      all: true,
      names: ["claude.ai Gmail"],
    });
    set({ all: false, connector: { name: "claude.ai Gmail", off: false } });
    expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({ all: false, names: [] });
  });

  it("refuses accounts that are not Claude, and survives a restart", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    expect(
      h.client({
        type: "instance.setConnectors",
        payload: { instanceId: REPLAY_INSTANCE_ID, all: true },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "connectors_unsupported" } });
    h.client({ type: "instance.setConnectors", payload: { instanceId: OTHER, all: true } });
    await h.crashAndRestart();
    expect(h.store.read.instance(OTHER)?.connectorsOff.all).toBe(true);
  });
});

describe("local MCP servers (decision 280)", () => {
  const unity = { name: "unityMCP", source: "claude-desktop", transport: "local" } as const;
  const godot = { name: "godot", source: "claude-code", transport: "local" } as const;

  it("a Claude account starts with no local servers on", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    expect(h.store.read.instance(OTHER)?.localMcp).toEqual([]);
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([]);
  });

  it("turns a server on and off", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const set = (name: string, on: boolean) =>
      h.client({ type: "instance.setLocalMcp", payload: { instanceId: OTHER, name, on } });
    set("unityMCP", true);
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual(["unityMCP"]);
    const before = h.count("events");
    set("unityMCP", true);
    expect(h.count("events")).toBe(before);
    set("unityMCP", false);
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([]);
  });

  it("keeps a project's server under its project, apart from the same name elsewhere (decision 311)", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const projectId = "prj_01900000-0000-7000-8000-000000000000" as ProjectId;
    h.client({
      type: "instance.setLocalMcp",
      payload: { instanceId: OTHER, name: "unityMCP", projectId, on: true },
    });
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([
      "prj_01900000-0000-7000-8000-000000000000:unityMCP",
    ]);
    h.client({
      type: "instance.setLocalMcp",
      payload: { instanceId: OTHER, name: "unityMCP", on: false },
    });
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([
      "prj_01900000-0000-7000-8000-000000000000:unityMCP",
    ]);
  });

  it("keeps a project file's switch with its entry's fingerprint, one at a time (decision 312)", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const projectId = "prj_01900000-0000-7000-8000-000000000000" as ProjectId;
    const set = (approval: string, on: boolean) =>
      h.client({
        type: "instance.setLocalMcp",
        payload: { instanceId: OTHER, name: "db", projectId, approval, on },
      });
    set("aaaa", true);
    set("bbbb", true);
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([`${projectId}:db#bbbb`]);
    set("bbbb", false);
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual([]);
  });

  it("refuses accounts that are not Claude, and survives a restart", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    expect(
      h.client({
        type: "instance.setLocalMcp",
        payload: { instanceId: REPLAY_INSTANCE_ID, name: "unityMCP", on: true },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "local_mcp_unsupported" } });
    h.client({
      type: "instance.setLocalMcp",
      payload: { instanceId: OTHER, name: "godot", on: true },
    });
    await h.crashAndRestart();
    expect(h.store.read.instance(OTHER)?.localMcpOn).toEqual(["godot"]);
  });

  it("keeps a reported list sorted and drops an unchanged one", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    h.submit({
      type: "instance.localMcp",
      payload: { instanceId: OTHER, servers: [unity, godot] },
    });
    expect(h.store.read.instance(OTHER)?.localMcp).toEqual([godot, unity]);
    const before = h.count("events");
    h.submit({
      type: "instance.localMcp",
      payload: { instanceId: OTHER, servers: [godot, unity] },
    });
    expect(h.count("events")).toBe(before);
  });
});

describe("an account's logo and models switched off (decision 295)", () => {
  it("keeps both, once each, through a restart, and clears them", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    expect(h.store.read.instance(OTHER)).toMatchObject({ hiddenModels: [], logo: null });
    expect(
      h.client({
        type: "instance.update",
        payload: { instanceId: OTHER, logo: "aws", hiddenModels: ["nova-pro", " nova-pro", "v3"] },
      }).status,
    ).toBe("accepted");
    await h.crashAndRestart();
    expect(h.store.read.instance(OTHER)).toMatchObject({
      hiddenModels: ["nova-pro", "v3"],
      logo: "aws",
    });
    h.client({
      type: "instance.update",
      payload: { instanceId: OTHER, logo: null, hiddenModels: [] },
    });
    expect(h.store.read.instance(OTHER)).toMatchObject({ hiddenModels: [], logo: null });
  });

  it("refuses a logo it does not know, an id with a space, and more than 500 ids", () => {
    const many = Array.from({ length: 501 }, (_, i) => `m${i}`);
    for (const payload of [
      { logo: "gcp" },
      { hiddenModels: ["two words"] },
      { hiddenModels: many },
    ]) {
      const parsed = InstanceUpdate.safeParse({
        type: "instance.update",
        payload: { instanceId: OTHER, ...payload },
      });
      expect(parsed.success, JSON.stringify(payload).slice(0, 40)).toBe(false);
    }
    const fine = InstanceUpdate.safeParse({
      type: "instance.update",
      payload: { instanceId: OTHER, logo: "bedrock", hiddenModels: many.slice(0, 500) },
    });
    expect(fine.success).toBe(true);
  });
});

describe("gateway accounts (decision 292)", () => {
  it("keeps a Claude account's own model list, once each, and refuses one for other kinds", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const update = (instanceId: InstanceId, customModels: string[]) =>
      h.client({ type: "instance.update", payload: { instanceId, customModels } });
    expect(update(OTHER, ["kimi-k3.1", " glm-5.3", "kimi-k3.1"])).toMatchObject({
      status: "accepted",
    });
    expect(h.store.read.instance(OTHER)?.customModels).toEqual(["kimi-k3.1", "glm-5.3"]);
    expect(update(REPLAY_INSTANCE_ID, ["kimi-k3.1"])).toMatchObject({
      status: "rejected",
      error: { code: "validation_failed" },
    });
    // A model id with a space in it is not an id.
    const parsed = InstanceUpdate.safeParse({
      type: "instance.update",
      payload: { instanceId: OTHER, customModels: ["kimi k3"] },
    });
    expect(parsed.success).toBe(false);
    await h.crashAndRestart();
    expect(h.store.read.instance(OTHER)?.customModels).toEqual(["kimi-k3.1", "glm-5.3"]);
    update(OTHER, []);
    expect(h.store.read.instance(OTHER)?.customModels).toEqual([]);
  });

  it("keeps a secret on the server: listed by name only, kept when sent back empty, never in an event", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const env = createAccountEnv(h.sqlite);
    const checked: string[] = [];
    const services = h.services({
      accountEnv: env,
      providers: {
        checkAuth: async (id) => {
          checked.push(id);
        },
        refreshCatalog: async () => {},
        setup: () => null,
      },
    });
    const base = { name: "ANTHROPIC_BASE_URL", value: "http://127.0.0.1:4401", secret: false };
    const token = { name: "ANTHROPIC_AUTH_TOKEN", value: "sk-very-secret", secret: true };
    expect(
      await services.call("instance.setEnvironment", { instanceId: OTHER, entries: [base, token] }),
    ).toEqual({
      entries: [{ name: "ANTHROPIC_AUTH_TOKEN", value: null, secret: true }, { ...base }],
    });
    // The token's value is never returned, and sending it back empty keeps it.
    await services.call("instance.setEnvironment", {
      instanceId: OTHER,
      entries: [
        { ...token, value: null },
        { name: "ANTHROPIC_MODEL", value: "kimi-k3.1", secret: false },
      ],
    });
    expect(env.values(OTHER)).toEqual({
      ANTHROPIC_AUTH_TOKEN: "sk-very-secret",
      ANTHROPIC_MODEL: "kimi-k3.1",
    });
    expect(await services.call("instance.environment", { instanceId: OTHER })).toEqual({
      entries: [
        { name: "ANTHROPIC_AUTH_TOKEN", value: null, secret: true },
        { name: "ANTHROPIC_MODEL", value: "kimi-k3.1", secret: false },
      ],
    });
    expect(checked).toEqual([OTHER, OTHER]);
    const leaked = h.sqlite
      .prepare("SELECT COUNT(*) AS c FROM events WHERE payload LIKE '%sk-very-secret%'")
      .get();
    expect(Number(leaked?.c)).toBe(0);
  });

  it("refuses the account's config folder, a name twice, and a new secret with no value", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const services = h.services({ accountEnv: createAccountEnv(h.sqlite) });
    const set = (entries: object[]) =>
      services.call("instance.setEnvironment", { instanceId: OTHER, entries });
    for (const entries of [
      [{ name: "CLAUDE_CONFIG_DIR", value: "/elsewhere", secret: false }],
      [{ name: "CODEFORGE_PORT", value: "1", secret: false }],
      [
        { name: "AWS_PROFILE", value: "a", secret: false },
        { name: "aws_profile", value: "b", secret: false },
      ],
      [{ name: "OPENAI_API_KEY", value: null, secret: true }],
    ]) {
      await expect(set(entries)).rejects.toMatchObject({ code: "validation_failed" });
    }
    await expect(
      services.call("instance.setEnvironment", { instanceId: REPLAY_INSTANCE_ID, entries: [] }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("tells the client why a gateway did not list its models (decision 293)", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const services = h.services({
      providers: {
        checkAuth: async () => {},
        refreshCatalog: async () => {
          throw new GatewayModelsError("auth_required", "The gateway refused the account's token.");
        },
        setup: () => null,
      },
    });
    await expect(
      services.call("instance.refreshCatalog", { instanceId: OTHER }),
    ).rejects.toMatchObject({ code: "auth_required" });
  });

  it("keeps the gateway a sign-in check reports, and offers no CLI sign-in for it (decision 294)", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const report = (gateway: string | null) =>
      h.submit({
        type: "instance.auth",
        payload: { instanceId: OTHER, authState: "ok", identity: null, gateway },
      });
    report("127.0.0.1:4401");
    expect(h.store.read.instance(OTHER)?.gateway).toBe("127.0.0.1:4401");
    const before = h.count("events");
    report("127.0.0.1:4401");
    expect(h.count("events")).toBe(before);
    await h.crashAndRestart();
    expect(h.store.read.instance(OTHER)?.gateway).toBe("127.0.0.1:4401");
    // Variables cleared: the next check reports no gateway.
    report(null);
    expect(h.store.read.instance(OTHER)?.gateway).toBeNull();
  });

  it("drops the variables of accounts that are gone", async () => {
    const h = await createHarness({ extraInstances: [account(OTHER, { kind: "claude" })] });
    const env = createAccountEnv(h.sqlite);
    env.set(OTHER, [{ name: "AWS_PROFILE", value: "bedrock", secret: false }]);
    env.set(SAME_HOME, [{ name: "AWS_PROFILE", value: "old", secret: false }]);
    env.prune(new Set([OTHER]));
    expect(env.values(OTHER)).toEqual({ AWS_PROFILE: "bedrock" });
    expect(env.values(SAME_HOME)).toEqual({});
    expect(env.digest(SAME_HOME)).toBe("");
    expect(env.digest(OTHER)).not.toBe("");
  });
});
