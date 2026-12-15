import type { RuntimeMode } from "@codeforge/contracts";
import type { AdapterEvent } from "@codeforge/core";
import { noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ClaudeHost, createClaudeAdapter, probeClaudeModels } from "./adapter.ts";

type Query = NonNullable<ClaudeHost["query"]>;
type CanUseTool = NonNullable<NonNullable<Parameters<Query>[0]["options"]>["canUseTool"]>;

/** The SDK's query, faked: it records the mode changes it is sent and hands back `canUseTool`. */
function fakeSdk() {
  const modes: string[] = [];
  let canUseTool: CanUseTool | undefined;
  const never = new Promise<never>(() => {});
  const query = ((args: Parameters<Query>[0]) => {
    canUseTool = args.options?.canUseTool;
    return {
      setPermissionMode: async (mode: string) => {
        modes.push(mode);
        return undefined;
      },
      setModel: async () => {},
      applyFlagSettings: async () => {},
      interrupt: async () => {},
      [Symbol.asyncIterator]: () => ({ next: () => never }),
    };
  }) as unknown as Query;
  let n = 0;
  /** The CLI asking whether it may use a tool. */
  const ask = (toolName: string, input: Record<string, unknown>) => {
    n += 1;
    if (!canUseTool) throw new Error("no session is open");
    return canUseTool(toolName, input, {
      signal: new AbortController().signal,
      toolUseID: `tool_${n}`,
    } as Parameters<CanUseTool>[2]);
  };
  return { query, modes, ask };
}

async function open(runtimeMode: RuntimeMode) {
  const sdk = fakeSdk();
  const adapter = createClaudeAdapter({
    executablePath: "/bin/claude",
    env: {},
    spawn: () => {
      throw new Error("the fake SDK starts no process");
    },
    killTree: async () => {},
    logger: noopLogger,
    readAttachment: async () => "",
    query: sdk.query,
  });
  const session = await adapter.openSession({
    sessionId: "ses_1" as never,
    threadId: "thr_1" as never,
    cwd: "/work/app",
    runtimeMode,
  });
  const events: AdapterEvent[] = [];
  session.onEvent((e) => events.push(e));
  await session.startTurn({ runId: "run_1" as never, attempt: 1, text: "go", runtimeMode });
  const asks = () => events.filter((e) => e.type === "ask-opened");
  return { sdk, session, asks };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("a mode chosen while a turn runs (decision 221)", () => {
  it("supervised asks before a command, as before", async () => {
    const { sdk, asks } = await open("supervised");
    void sdk.ask("Bash", { command: "ls" });
    await tick();
    expect(asks()).toHaveLength(1);
  });

  it("full access stops the asking at once: the adapter allows what the CLI still asks about", async () => {
    const { sdk, session, asks } = await open("supervised");
    await session.applyMode?.({ runtimeMode: "full-access", agentMode: null });
    await expect(sdk.ask("Bash", { command: "ls" })).resolves.toEqual({
      behavior: "allow",
      updatedInput: { command: "ls" },
    });
    expect(asks()).toEqual([]);
    // Bypass is granted when the process starts: one started below it is not asked for it.
    expect(sdk.modes).toEqual([]);
  });

  it("a question from the agent still reaches the user in full access", async () => {
    const { sdk, session, asks } = await open("supervised");
    await session.applyMode?.({ runtimeMode: "full-access", agentMode: null });
    void sdk.ask("AskUserQuestion", { questions: [{ question: "Which one?", options: [] }] });
    await tick();
    expect(asks()).toMatchObject([{ kind: "question" }]);
  });

  it("auto-edit and supervised are the CLI's own modes, set live", async () => {
    const { sdk, session, asks } = await open("supervised");
    await session.applyMode?.({ runtimeMode: "auto-edit", agentMode: null });
    expect(sdk.modes).toEqual(["acceptEdits"]);
    // Whatever the CLI still asks about in that mode goes to the user.
    void sdk.ask("Bash", { command: "ls" });
    await tick();
    expect(asks()).toHaveLength(1);
    // After full access the CLI goes back to the mode it can take.
    await session.applyMode?.({ runtimeMode: "full-access", agentMode: null });
    await session.applyMode?.({ runtimeMode: "supervised", agentMode: null });
    expect(sdk.modes).toEqual(["acceptEdits", "default"]);
  });

  it("a process started in full access leaves and re-enters it live", async () => {
    const { sdk, session } = await open("full-access");
    await session.applyMode?.({ runtimeMode: "supervised", agentMode: null });
    await session.applyMode?.({ runtimeMode: "full-access", agentMode: null });
    expect(sdk.modes).toEqual(["default", "bypassPermissions"]);
  });

  it("the next turn does not send a mode the session already took", async () => {
    const { sdk, session } = await open("supervised");
    await session.applyMode?.({ runtimeMode: "auto-edit", agentMode: null });
    await session.startTurn({
      runId: "run_2" as never,
      attempt: 1,
      text: "more",
      runtimeMode: "auto-edit",
    });
    expect(sdk.modes).toEqual(["acceptEdits"]);
  });
});

describe("a turn's cost in a resumed conversation (decision 242)", () => {
  /** A session whose CLI reports `total` as its running cost at the end of the first turn. */
  async function firstTurnCost(resumeRef: string | undefined, total: number) {
    let deliver: (message: unknown) => void = () => {};
    const first = new Promise<unknown>((resolve) => {
      deliver = resolve;
    });
    const never = new Promise<never>(() => {});
    let sent = false;
    const query = (() => ({
      setPermissionMode: async () => undefined,
      setModel: async () => {},
      applyFlagSettings: async () => {},
      interrupt: async () => {},
      [Symbol.asyncIterator]: () => ({
        next: async () => {
          if (sent) return never;
          sent = true;
          return { done: false, value: await first };
        },
      }),
    })) as unknown as Query;
    const asked: string[] = [];
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query,
      conversationExists: async () => true,
      restoredCost: async (id) => {
        asked.push(id);
        return 38.28;
      },
    });
    const session = await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
      resumeRef,
    });
    const events: AdapterEvent[] = [];
    session.onEvent((e) => events.push(e));
    await session.startTurn({
      runId: "run_1" as never,
      attempt: 1,
      text: "go",
      runtimeMode: "supervised",
    });
    deliver({ type: "result", subtype: "success", usage: {}, total_cost_usd: total });
    await tick();
    await tick();
    const usage = events.find((e) => e.type === "item-updated" && e.kind === "usage");
    const cost = (usage as unknown as { payload: { costUsd: number } } | undefined)?.payload
      .costUsd;
    return { cost, asked };
  }

  it("leaves out what the conversation cost before this process resumed it", async () => {
    const { cost, asked } = await firstTurnCost("conv-1", 41.48);
    expect(asked).toEqual(["conv-1"]);
    expect(cost).toBeCloseTo(3.2);
  });

  it("is the CLI's whole total in a conversation that starts fresh", async () => {
    const { cost, asked } = await firstTurnCost(undefined, 0.5);
    expect(asked).toEqual([]);
    expect(cost).toBeCloseTo(0.5);
  });
});

describe("switching connectors in open sessions (decision 272)", () => {
  function fakeToggling(refuse = false) {
    const toggles: [string, boolean][] = [];
    const never = new Promise<never>(() => {});
    const query = (() => ({
      setPermissionMode: async () => undefined,
      setModel: async () => {},
      applyFlagSettings: async () => {},
      interrupt: async () => {},
      mcpServerStatus: async () => [
        { name: "claude.ai Gmail", status: "connected", scope: "claudeai" },
        { name: "claude.ai Slack", status: "connected", scope: "claudeai" },
        { name: "codeforge", status: "connected", scope: "dynamic" },
      ],
      toggleMcpServer: async (name: string, on: boolean) => {
        if (refuse) throw new Error("refused");
        toggles.push([name, on]);
      },
      [Symbol.asyncIterator]: () => ({ next: () => never }),
    })) as unknown as Query;
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query,
      connectorsOff: () => ({ all: false, names: [] }),
      reportConnectors: () => {},
    });
    return { adapter, toggles };
  }
  const open = (adapter: ReturnType<typeof createClaudeAdapter>) =>
    adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });

  it("switches one connector, then all of them, in a session that is open", async () => {
    const { adapter, toggles } = fakeToggling();
    await open(adapter);
    await adapter.applyConnectors?.({ all: false, names: ["claude.ai Gmail"] });
    expect(toggles).toEqual([["claude.ai Gmail", false]]);
    await adapter.applyConnectors?.({ all: false, names: [] });
    expect(toggles.at(-1)).toEqual(["claude.ai Gmail", true]);
    toggles.length = 0;
    // All off and on again go connector by connector, leaving CodeForge's own tools alone.
    await adapter.applyConnectors?.({ all: true, names: [] });
    expect(toggles).toEqual([
      ["claude.ai Gmail", false],
      ["claude.ai Slack", false],
    ]);
    toggles.length = 0;
    await adapter.applyConnectors?.({ all: false, names: ["claude.ai Slack"] });
    expect(toggles).toEqual([["claude.ai Gmail", true]]);
  });

  it("keeps going when a session refuses the switch, and does nothing with no session open", async () => {
    const idle = fakeToggling();
    await idle.adapter.applyConnectors?.({ all: true, names: [] });
    expect(idle.toggles).toEqual([]);
    const { adapter } = fakeToggling(true);
    await open(adapter);
    await expect(
      adapter.applyConnectors?.({ all: false, names: ["claude.ai Gmail"] }),
    ).resolves.toBeUndefined();
  });

  it("applies two quick switches in order, so the session ends as the account says", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const toggles: [string, boolean][] = [];
    const never = new Promise<never>(() => {});
    const query = (() => ({
      setPermissionMode: async () => undefined,
      setModel: async () => {},
      applyFlagSettings: async () => {},
      interrupt: async () => {},
      mcpServerStatus: async () => [],
      toggleMcpServer: async (name: string, on: boolean) => {
        if (toggles.length === 0) await gate;
        toggles.push([name, on]);
      },
      [Symbol.asyncIterator]: () => ({ next: () => never }),
    })) as unknown as Query;
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query,
      connectorsOff: () => ({ all: false, names: [] }),
      reportConnectors: () => {},
    });
    await open(adapter);
    const first = adapter.applyConnectors?.({ all: false, names: ["claude.ai Gmail"] });
    const second = adapter.applyConnectors?.({ all: false, names: [] });
    release();
    await Promise.all([first, second]);
    expect(toggles).toEqual([
      ["claude.ai Gmail", false],
      ["claude.ai Gmail", true],
    ]);
  });

  it("forgets a session once it is closed", async () => {
    const { adapter, toggles } = fakeToggling();
    const session = await open(adapter);
    await session.close();
    await adapter.applyConnectors?.({ all: false, names: ["claude.ai Gmail"] });
    expect(toggles).toEqual([]);
  });
});

describe("connectors (decision 272)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** A session whose CLI lists `status` as its servers (or has no status call at all). */
  async function withConnectors(
    status: (() => Promise<unknown[]>) | null,
    connectorsOff = { all: false, names: [] as string[] },
  ) {
    let options: Record<string, unknown> = {};
    const never = new Promise<never>(() => {});
    const query = ((args: Parameters<Query>[0]) => {
      options = (args.options ?? {}) as Record<string, unknown>;
      return {
        setPermissionMode: async () => undefined,
        setModel: async () => {},
        applyFlagSettings: async () => {},
        interrupt: async () => {},
        ...(status ? { mcpServerStatus: status } : {}),
        [Symbol.asyncIterator]: () => ({ next: () => never }),
      };
    }) as unknown as Query;
    const reported: unknown[] = [];
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query,
      connectorsOff: () => connectorsOff,
      reportConnectors: (list) => reported.push(list),
    });
    const session = await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });
    return { options: () => options, reported, session };
  }

  it("starts a session with the account's off connectors denied and reports the rest", async () => {
    const { options, reported } = await withConnectors(
      async () => [{ name: "claude.ai Slack", status: "connected", scope: "claudeai" }],
      { all: false, names: ["claude.ai Gmail"] },
    );
    expect(options().settings).toEqual({ deniedMcpServers: [{ serverName: "claude.ai Gmail" }] });
    // Settings from the user's files still stay out (05).
    expect(options().settingSources).toEqual([]);
    await vi.advanceTimersByTimeAsync(3000);
    expect(reported).toEqual([[{ name: "claude.ai Slack", status: "connected" }]]);
  });

  it("opens and runs when the status call fails or is missing", async () => {
    for (const status of [
      async () => {
        throw new Error("no status");
      },
      null,
    ]) {
      const { reported, session } = await withConnectors(status);
      expect(session.sessionId).toBe("ses_1");
      await vi.advanceTimersByTimeAsync(30000);
      expect(reported).toEqual([]);
    }
  });
});

describe("local MCP servers (decision 280)", () => {
  const unity = { type: "stdio" as const, command: "uvx", args: ["mcp-for-unity"] };
  const godot = { type: "stdio" as const, command: "npx", env: { KEY: "s3cret" } };

  function fakeLocal(on: Record<string, typeof unity | typeof godot>) {
    let options: Record<string, unknown> = {};
    const calls: unknown[] = [];
    const never = new Promise<never>(() => {});
    const query = ((args: Parameters<Query>[0]) => {
      options = (args.options ?? {}) as Record<string, unknown>;
      return {
        setPermissionMode: async () => undefined,
        setModel: async () => {},
        applyFlagSettings: async () => {},
        interrupt: async () => {},
        mcpServerStatus: async () => [],
        toggleMcpServer: async (name: string, enabled: boolean) => {
          calls.push(["toggle", name, enabled]);
        },
        setMcpServers: async (servers: Record<string, unknown>) => {
          calls.push(["set", Object.keys(servers).sort()]);
          return { added: [], removed: [], errors: {} };
        },
        [Symbol.asyncIterator]: () => ({ next: () => never }),
      };
    }) as unknown as Query;
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query,
      connectorsOff: () => ({ all: false, names: [] }),
      reportConnectors: () => {},
      localMcp: () => on,
    });
    const openOne = (toolServer = true) =>
      adapter.openSession({
        sessionId: "ses_1" as never,
        threadId: "thr_1" as never,
        cwd: "/work/app",
        runtimeMode: "supervised",
        ...(toolServer
          ? {
              toolServer: {
                name: "codeforge",
                url: "http://127.0.0.1:1/mcp",
                headers: {},
                tools: ["rename_thread"],
              },
            }
          : {}),
      });
    return { adapter, calls, options: () => options, openOne };
  }

  it("starts a session with the account's on local servers", async () => {
    const { options, openOne } = fakeLocal({ unityMCP: unity });
    await openOne();
    const servers = options().mcpServers as Record<string, unknown>;
    expect(Object.keys(servers).sort()).toEqual(["codeforge", "unityMCP"]);
    expect(servers.unityMCP).toEqual(unity);
    // Only CodeForge's own tools run without asking.
    expect(options().allowedTools).toEqual(["mcp__codeforge__rename_thread"]);
  });

  it("leaves the options as before with none on", async () => {
    const withTools = fakeLocal({});
    await withTools.openOne();
    expect(Object.keys(withTools.options().mcpServers as object)).toEqual(["codeforge"]);
    const bare = fakeLocal({});
    await bare.openOne(false);
    expect(bare.options().mcpServers).toBeUndefined();
    const onlyLocal = fakeLocal({ unityMCP: unity });
    await onlyLocal.openOne(false);
    expect(Object.keys(onlyLocal.options().mcpServers as object)).toEqual(["unityMCP"]);
    expect(onlyLocal.options().allowedTools).toBeUndefined();
  });

  it("turns servers off and on in an open session", async () => {
    const { adapter, calls, openOne } = fakeLocal({ unityMCP: unity });
    await openOne();
    await adapter.applyLocalMcp?.(() => ({}));
    await adapter.applyLocalMcp?.(() => ({ unityMCP: unity }));
    // One the session did not start with is added; turning it off later is a toggle.
    await adapter.applyLocalMcp?.(() => ({ unityMCP: unity, godot }));
    await adapter.applyLocalMcp?.(() => ({ unityMCP: unity }));
    await adapter.applyLocalMcp?.(() => ({ unityMCP: unity, godot }));
    expect(calls).toEqual([
      ["toggle", "unityMCP", false],
      ["toggle", "unityMCP", true],
      ["set", ["godot"]],
      ["toggle", "godot", false],
      ["toggle", "godot", true],
    ]);
  });

  it("runs connector and local switches one at a time, in order", async () => {
    const { adapter, calls, openOne } = fakeLocal({ unityMCP: unity });
    await openOne();
    await Promise.all([
      adapter.applyConnectors?.({ all: false, names: ["claude.ai Gmail"] }),
      adapter.applyLocalMcp?.(() => ({})),
      adapter.applyConnectors?.({ all: false, names: [] }),
    ]);
    expect(calls).toEqual([
      ["toggle", "claude.ai Gmail", false],
      ["toggle", "unityMCP", false],
      ["toggle", "claude.ai Gmail", true],
    ]);
  });
});

describe("a gateway account's default model (decision 292)", () => {
  /** A fake SDK that records the model of every query and every model switch. */
  function recordingSdk() {
    const models: (string | undefined)[] = [];
    const switched: (string | undefined)[] = [];
    const never = new Promise<never>(() => {});
    const query = ((args: Parameters<Query>[0]) => {
      models.push(args.options?.model);
      const oneShot = typeof args.prompt === "string";
      const done = { type: "result", subtype: "success", is_error: false, result: "A title" };
      let sent = false;
      return {
        setPermissionMode: async () => undefined,
        setModel: async (model?: string) => {
          switched.push(model);
        },
        applyFlagSettings: async () => {},
        interrupt: async () => {},
        [Symbol.asyncIterator]: () => ({
          next: () => {
            if (!oneShot) return never;
            if (sent) return Promise.resolve({ done: true, value: undefined });
            sent = true;
            return Promise.resolve({ done: false, value: done });
          },
        }),
      };
    }) as unknown as Query;
    return { query, models, switched };
  }

  const adapterWith = (sdk: ReturnType<typeof recordingSdk>, defaultModel?: string) =>
    createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query: sdk.query,
      ...(defaultModel ? { defaultModel } : {}),
    });

  const turn = (attempt: number, model?: string | null) => ({
    runId: "run_1" as never,
    attempt,
    text: "go",
    runtimeMode: "supervised" as const,
    ...(model === undefined ? {} : { modelSelection: { model, effort: null, agentMode: null } }),
  });

  it("runs sessions and one-shot calls on the account's model when none is chosen", async () => {
    const sdk = recordingSdk();
    const adapter = adapterWith(sdk, "kimi-k3.1");
    const session = await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });
    await session.startTurn(turn(1));
    await expect(adapter.sideCall?.({ cwd: "/work/app", prompt: "Name it" })).resolves.toBe(
      "A title",
    );
    expect(sdk.models).toEqual(["kimi-k3.1", "kimi-k3.1"]);
    // Choosing a model and then clearing the choice goes back to the account's, not the CLI's.
    await session.startTurn(turn(2, "glm-5.3"));
    await session.startTurn(turn(3, null));
    expect(sdk.switched).toEqual(["glm-5.3", "kimi-k3.1"]);
  });

  it("leaves the CLI's own default and haiku in place for other accounts", async () => {
    const sdk = recordingSdk();
    const adapter = adapterWith(sdk);
    const session = await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });
    await session.startTurn(turn(1));
    await adapter.sideCall?.({ cwd: "/work/app", prompt: "Name it" });
    expect(sdk.models).toEqual([undefined, "haiku"]);
  });
});

describe("this machine's skills (decision 343)", () => {
  it.each([
    ["/data/skills-plugin", [{ type: "local", path: "/data/skills-plugin" }]],
    [null, undefined],
  ])("a session with the skills folder %s", async (folder, plugins) => {
    let options: Parameters<Query>[0]["options"];
    const never = new Promise<never>(() => {});
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query: ((args: Parameters<Query>[0]) => {
        options = args.options;
        return { [Symbol.asyncIterator]: () => ({ next: () => never }) };
      }) as unknown as Query,
      skillsPlugin: () => folder,
    });
    await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });
    expect(options?.plugins).toEqual(plugins);
    // The user's settings, hooks and permissions still stay out (05).
    expect(options?.settingSources).toEqual([]);
  });
});

describe("the session's prompt (decision 345)", () => {
  it.each([
    ["Be brief.", { type: "preset", preset: "claude_code", append: "Be brief." }],
    [null, { type: "preset", preset: "claude_code" }],
  ])("is Claude Code's own, followed by the instructions %s", async (text, systemPrompt) => {
    let options: Parameters<Query>[0]["options"];
    const asked: string[] = [];
    const never = new Promise<never>(() => {});
    const adapter = createClaudeAdapter({
      executablePath: "/bin/claude",
      env: {},
      spawn: () => {
        throw new Error("the fake SDK starts no process");
      },
      killTree: async () => {},
      logger: noopLogger,
      readAttachment: async () => "",
      query: ((args: Parameters<Query>[0]) => {
        options = args.options;
        return { [Symbol.asyncIterator]: () => ({ next: () => never }) };
      }) as unknown as Query,
      instructions: (cwd) => {
        asked.push(cwd);
        return text;
      },
    });
    await adapter.openSession({
      sessionId: "ses_1" as never,
      threadId: "thr_1" as never,
      cwd: "/work/app",
      runtimeMode: "supervised",
    });
    expect(asked).toEqual(["/work/app"]);
    expect(options?.systemPrompt).toEqual(systemPrompt);
    expect(options?.settingSources).toEqual([]);
  });
});

describe("the CLI's own model list (decision 342)", () => {
  const host = (supportedModels: () => Promise<unknown>) => {
    const seen: { signal?: AbortSignal | undefined } = {};
    const query = ((args: Parameters<Query>[0]) => {
      seen.signal = args.options?.abortController?.signal;
      return { supportedModels };
    }) as unknown as Query;
    const spawn = () => {
      throw new Error("the fake SDK starts no process");
    };
    return { seen, host: { executablePath: "/bin/claude", env: {}, spawn, query } };
  };

  it("keeps full names and marks the model the default row stands for", async () => {
    const efforts = ["low", "high"];
    const { host: h, seen } = host(async () => [
      { value: "default", resolvedModel: "claude-opus-5-5", displayName: "Default" },
      {
        value: "opus",
        resolvedModel: "claude-opus-5-5",
        displayName: "Opus 5.5",
        supportsEffort: true,
        supportedEffortLevels: efforts,
      },
      { value: "claude-opus-5", resolvedModel: "claude-opus-5", displayName: "Opus 5" },
    ]);
    expect(await probeClaudeModels(h, "/w")).toEqual([
      { id: "opus", label: "Opus 5.5", isDefault: true, efforts, defaultEffort: null },
      { id: "claude-opus-5", label: "Opus 5", isDefault: false, efforts: [], defaultEffort: null },
    ]);
    // The CLI is stopped once it has answered.
    expect(seen.signal?.aborted).toBe(true);
  });

  it("stops the CLI when it cannot list them", async () => {
    const { host: h, seen } = host(async () => {
      throw new Error("no");
    });
    await expect(probeClaudeModels(h, "/w")).rejects.toThrow("no");
    expect(seen.signal?.aborted).toBe(true);
  });
});
