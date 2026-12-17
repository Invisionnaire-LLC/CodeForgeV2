import type { RunId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { sanitizeFixtureEntry } from "./fixtures.ts";
import {
  capOutput,
  createTranslator,
  editPreview,
  type PermissionRequest,
  permissionResult,
} from "./translate.ts";

const request: PermissionRequest = {
  toolName: "Bash",
  input: { command: "rm -rf build" },
  suggestions: [{ type: "addRules", destination: "localSettings", rules: [] }],
};

describe("permissionResult", () => {
  it("allows with the original input", () => {
    expect(permissionResult({ optionId: "allow" }, request)).toEqual({
      behavior: "allow",
      updatedInput: request.input,
    });
  });

  it("scopes 'allow for this session' rules to the session, never the user's files", () => {
    const result = permissionResult({ optionId: "allow-session" }, request);
    expect(result).toMatchObject({ behavior: "allow" });
    if (result.behavior !== "allow") return;
    expect(result.updatedPermissions?.map((p) => p.destination)).toEqual(["session"]);
  });

  it("denies, passing the user's feedback to the agent", () => {
    expect(permissionResult({ decline: { feedback: "use make clean" } }, request)).toEqual({
      behavior: "deny",
      message: "use make clean",
    });
    expect(permissionResult({ optionId: "deny" }, request).behavior).toBe("deny");
  });

  it("answers questions through the tool input", () => {
    const q: PermissionRequest = { toolName: "AskUserQuestion", input: { questions: [] } };
    expect(permissionResult({ answers: { "Which db?": "SQLite" } }, q)).toEqual({
      behavior: "allow",
      updatedInput: { questions: [], answers: { "Which db?": "SQLite" } },
    });
  });
});

describe("capOutput", () => {
  it("keeps head and tail and never splits a code point", () => {
    const long = "😀".repeat(20_000);
    const capped = capOutput(long);
    expect(capped).toContain("characters omitted");
    expect(capped.includes("\uFFFD")).toBe(false);
    expect(Array.from(capped.split("\n")[0] ?? "").every((c) => c === "😀")).toBe(true);
  });

  it("leaves short output alone", () => {
    expect(capOutput("ok\n")).toBe("ok\n");
  });
});

describe("editPreview", () => {
  it("marks removed and added lines", () => {
    expect(editPreview("a\nb", "c")).toBe("-a\n-b\n+c");
  });
});

describe("sanitizeFixtureEntry", () => {
  const facts = { cwd: "C:\\Users\\sam\\work\\app", home: "C:\\Users\\sam", username: "sam" };

  it("rewrites folders and the user name, even inside split JSON fragments", () => {
    const entry = {
      t: "msg" as const,
      m: {
        type: "stream_event",
        event: { delta: { partial_json: '{"file_path": "C:\\\\Users\\\\Sam\\\\' } },
        cwd: "C:\\Users\\sam\\work\\app",
        home: "C:/Users/sam/notes",
      },
    };
    const text = JSON.stringify(sanitizeFixtureEntry(entry, facts));
    expect(text).not.toMatch(/sam/i);
    expect(text).toContain("/workspace");
    expect(text).toContain("~/notes");
  });

  it("drops the machine's tool, skill and connector inventory from init", () => {
    const init = {
      t: "msg" as const,
      m: {
        type: "system",
        subtype: "init",
        model: "m",
        skills: ["x"],
        mcp_servers: [{ name: "y" }],
      },
    };
    expect(sanitizeFixtureEntry(init, facts)).toEqual({
      t: "msg",
      m: { type: "system", subtype: "init", model: "m" },
    });
  });
});

describe("turn refs for rollback", () => {
  it("ends a turn with its transcript and last main-chain entry", async () => {
    const { createTranslator } = await import("./translate.ts");
    const t = createTranslator({ cwd: "/work" });
    const ref = { runId: "run_x" as never, attempt: 1 };
    t.beginTurn(ref);
    t.message({ type: "system", subtype: "init", session_id: "sess-1" });
    t.message({
      type: "assistant",
      uuid: "u-1",
      parent_tool_use_id: null,
      message: { content: [] },
    });
    t.message({ type: "user", uuid: "u-2", parent_tool_use_id: null, message: { content: [] } });
    // Subagent traffic is a side chain: never a fork point.
    t.message({
      type: "assistant",
      uuid: "side",
      parent_tool_use_id: "tool-1",
      message: { content: [] },
    });
    const out = t.message({
      type: "result",
      subtype: "success",
      is_error: false,
      usage: {},
      total_cost_usd: 0,
    });
    expect(out.find((e) => e.type === "turn-updated")).toMatchObject({
      phase: "ended",
      nativeTurnRef: "sess-1/u-2",
    });
  });

  it("forks the transcript the ref names, at that entry", async () => {
    const { createClaudeAdapter } = await import("./adapter.ts");
    const calls: unknown[] = [];
    const adapter = createClaudeAdapter({
      executablePath: "claude",
      env: {},
      spawn: () => {
        throw new Error("no spawn");
      },
      killTree: async () => {},
      readAttachment: async () => "",
      logger: {
        info() {},
        warn() {},
        error() {},
        debug() {},
        child() {
          return this;
        },
      } as never,
      forkSession: (async (id: string, options: unknown) => {
        calls.push([id, options]);
        return { sessionId: "forked" };
      }) as never,
    });
    const next = await adapter.rollbackConversation?.({
      cwd: "/work",
      resumeRef: "current",
      toTurnRef: "sess-1/u-2",
    });
    expect(next).toBe("forked");
    expect(calls).toEqual([["sess-1", { dir: "/work", upToMessageId: "u-2" }]]);
  });
});

describe("usage windows", () => {
  it("reports each window the CLI announces, as a meter with its reset time", () => {
    const t = createTranslator({ cwd: "/workspace" });
    const ref = { runId: "run_1" as RunId, attempt: 1 };
    t.beginTurn(ref);
    const event = (info: Record<string, unknown>) =>
      t.message({ type: "rate_limit_event", rate_limit_info: info });
    expect(
      event({
        status: "allowed_warning",
        rateLimitType: "seven_day",
        utilization: 0.83,
        resetsAt: 1_900_000_000,
      }),
    ).toEqual([
      {
        type: "limits-updated",
        ...ref,
        limits: [
          {
            id: "seven_day",
            windowMinutes: 10_080,
            usedPercent: 83,
            exceeded: false,
            resetAt: 1_900_000_000_000,
          },
        ],
      },
    ]);
    const [rejected] = event({
      status: "rejected",
      rateLimitType: "five_hour",
      resetsAt: 1_800_000_000,
    });
    expect(rejected).toMatchObject({
      limits: [
        { id: "seven_day" },
        {
          id: "five_hour",
          windowMinutes: 300,
          usedPercent: 100,
          exceeded: true,
          resetAt: 1_800_000_000_000,
        },
      ],
    });
  });
});

describe("subagents", () => {
  it("nests a subagent's work under its call and keeps it out of the turn's bookkeeping", () => {
    const t = createTranslator({ cwd: "/workspace" });
    const ref = { runId: "run_1" as RunId, attempt: 1 };
    t.beginTurn(ref);
    t.message({
      type: "assistant",
      uuid: "u1",
      message: {
        id: "m1",
        content: [
          { type: "tool_use", id: "task_1", name: "Task", input: { description: "Find tests" } },
        ],
        usage: { input_tokens: 100, output_tokens: 10 },
      },
      parent_tool_use_id: null,
    });
    const nested = t.message({
      type: "assistant",
      uuid: "sub-1",
      message: {
        id: "m2",
        content: [
          { type: "text", text: "Looking around." },
          { type: "tool_use", id: "grep_1", name: "Grep", input: { pattern: "describe(" } },
        ],
        usage: { input_tokens: 90_000, output_tokens: 10 },
      },
      parent_tool_use_id: "task_1",
    });
    expect(nested).toMatchObject([
      { type: "item-updated", kind: "assistant-text", parentNativeRef: "task_1" },
      { type: "item-updated", nativeRef: "grep_1", kind: "tool-call", parentNativeRef: "task_1" },
      { type: "item-updated", nativeRef: "task_1", status: "running", payload: { toolUses: 1 } },
    ]);
    expect(
      t.message({
        type: "user",
        uuid: "sub-2",
        message: {
          content: [{ type: "tool_result", tool_use_id: "grep_1", content: "a.test.ts" }],
        },
        parent_tool_use_id: "task_1",
      }),
    ).toMatchObject([{ nativeRef: "grep_1", status: "done" }]);
    // The turn ends at the main chain's last entry, and the meter counts only the main agent.
    const end = t.message({
      type: "result",
      subtype: "success",
      usage: { input_tokens: 1, output_tokens: 1 },
      modelUsage: { m: { contextWindow: 200_000 } },
    });
    expect(end.find((e) => e.type === "usage-updated")).toMatchObject({ contextUsed: 110 });
    expect(end.at(-1)).toMatchObject({ phase: "ended" });
  });
});

describe("a subagent's tokens and state (decision 333)", () => {
  const ref = { runId: "run_1" as RunId, attempt: 1 };
  type Update = { nativeRef: string; status: string; payload?: Record<string, unknown> };
  const spawn = (id: string, background = false) => ({
    type: "assistant",
    uuid: `u-${id}`,
    message: {
      id: `m-${id}`,
      content: [
        {
          type: "tool_use",
          id,
          name: "Agent",
          input: {
            description: "Read file a",
            prompt: "Read a.txt and say its words.",
            subagent_type: "Explore",
            run_in_background: background,
          },
        },
      ],
      usage: {},
    },
    parent_tool_use_id: null,
  });
  // The output on a subagent's message is the CLI's placeholder, never the real count.
  const step = (parent: string, n: number, input: number, cached: number) => ({
    type: "assistant",
    uuid: `s-${parent}-${n}`,
    message: {
      id: `s-${parent}-${n}`,
      model: "claude-haiku-4-5",
      content: [{ type: "tool_use", id: `${parent}-t${n}`, name: "Read", input: {} }],
      usage: { input_tokens: input, cache_read_input_tokens: cached, output_tokens: 2 },
    },
    parent_tool_use_id: parent,
  });
  const progress = (id: string, total: number, uses: number) => ({
    type: "system",
    subtype: "task_progress",
    tool_use_id: id,
    usage: { total_tokens: total, tool_uses: uses, duration_ms: 1 },
  });
  const ended = (id: string, status = "completed") => ({
    type: "system",
    subtype: "task_notification",
    tool_use_id: id,
    status,
    output_file: `/tasks/${id}.output`,
    summary: "alpha beta",
    usage: { total_tokens: 1, tool_uses: 2, duration_ms: 1 },
  });
  const launched = (id: string) => ({
    type: "user",
    uuid: `r-${id}`,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "Async agent…" }] },
    parent_tool_use_id: null,
    tool_use_result: { status: "async_launched", resolvedModel: "claude-haiku-4-5" },
  });
  const result = { type: "result", subtype: "success", usage: {} };
  const last = (events: unknown[], id: string) =>
    (events as Update[]).filter((e) => e.nativeRef === id).at(-1);

  it("adds up its requests and estimates the output the CLI does not say yet", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    expect(last(t.message(spawn("a1")), "a1")?.payload).toMatchObject({
      label: "Read file a",
      agentType: "Explore",
      prompt: "Read a.txt and say its words.",
    });
    // Progress for a request may come before its message or after it.
    expect(t.message(progress("a1", 1250, 1))).toEqual([]);
    expect(last(t.message(step("a1", 1, 1000, 0)), "a1")).toMatchObject({
      status: "running",
      payload: {
        inputTokens: 1000,
        cachedTokens: 0,
        outputTokens: 250,
        toolUses: 1,
        model: "claude-haiku-4-5",
      },
    });
    t.message(step("a1", 2, 500, 1000));
    expect(last(t.message(progress("a1", 1600, 2)), "a1")?.payload).toMatchObject({
      inputTokens: 2500,
      cachedTokens: 1000,
      outputTokens: 350,
      toolUses: 2,
    });
  });

  it("takes the exact totals from its transcript once it ends", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("a1"));
    t.message(step("a1", 1, 1000, 0));
    expect(t.endedAgent(ended("a1"))).toEqual({
      id: "a1",
      transcript: "/tasks/a1.output",
      last: 1,
    });
    // A background command's end names its output, which is no transcript.
    expect(t.endedAgent(ended("other"))).toBeNull();
    t.agentSpent("a1", { input: 2000, cached: 900, output: 77 });
    expect(last(t.message(ended("a1")), "a1")).toMatchObject({
      status: "running",
      payload: { inputTokens: 2000, cachedTokens: 900, outputTokens: 77 },
    });
    const done = t.message({
      type: "user",
      uuid: "r1",
      message: {
        content: [{ type: "tool_result", tool_use_id: "a1", content: "[hand-back] alpha beta" }],
      },
      parent_tool_use_id: null,
      tool_use_result: { status: "completed", content: [{ type: "text", text: "alpha beta" }] },
    });
    expect(last(done, "a1")).toMatchObject({ status: "done", payload: { result: "alpha beta" } });
  });

  it("keeps its own count when the transcript is missing requests it saw", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("a1"));
    t.message(step("a1", 1, 1000, 0));
    t.agentSpent("a1", { input: 10, cached: 0, output: 1 });
    expect(last(t.message(ended("a1")), "a1")?.payload).toMatchObject({ inputTokens: 1000 });
  });

  it("a background subagent runs until the CLI says it ended, not until it is launched", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("b1", true));
    expect(last(t.message(launched("b1")), "b1")).toMatchObject({
      status: "running",
      payload: { background: true, model: "claude-haiku-4-5" },
    });
    expect(last(t.message(ended("b1")), "b1")).toMatchObject({
      status: "done",
      payload: { result: "alpha beta" },
    });
    t.message(spawn("b2", true));
    t.message(launched("b2"));
    expect(last(t.message(ended("b2", "failed")), "b2")).toMatchObject({
      status: "failed",
      payload: { error: "alpha beta" },
    });
  });

  it("names the subagent whose tool call asks for approval, and no one for the main agent's", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("a1"));
    t.message(step("a1", 1, 10, 0));
    const asked = (toolUseID: string, toolName = "Write") =>
      t.permission({ toolName, input: {}, toolUseID }).events[0];
    expect(asked("a1-t1")).toMatchObject({ detail: { agent: "Read file a" } });
    expect(asked("a1-t1", "AskUserQuestion")).toMatchObject({ detail: { agent: "Read file a" } });
    expect(asked("a1")).not.toHaveProperty("detail.agent");
  });

  it("says how full its context is, once a turn's end told its model's window", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("b1", true));
    t.message(launched("b1"));
    const early = last(t.message(step("b1", 1, 1000, 500)), "b1")?.payload;
    expect(early).toMatchObject({ contextUsed: expect.any(Number) });
    expect(early).not.toHaveProperty("contextWindow");
    const modelUsage = { "claude-haiku-4-5[1m]": { contextWindow: 1_000_000 } };
    expect(last(t.message({ ...result, modelUsage }), "b1")?.payload).toMatchObject({
      leftRunning: true,
      contextWindow: 1_000_000,
    });
    t.beginTurn(ref);
    t.message(spawn("a1"));
    expect(last(t.message(step("a1", 1, 1000, 0)), "a1")?.payload).toMatchObject({
      contextWindow: 1_000_000,
    });
  });

  it("says a background subagent was left running when the turn ends first", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("b1", true));
    t.message(launched("b1"));
    const end = t.message(result);
    expect(last(end, "b1")).toMatchObject({ status: "stopped", payload: { leftRunning: true } });
    expect(end.at(-1)).toMatchObject({ phase: "ended" });
  });

  const answered = (id: string, parent: string) => ({
    type: "user",
    uuid: `r-${id}`,
    message: { content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] },
    parent_tool_use_id: parent,
  });

  it("follows one left running to its end, in the turn that started it", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("b1", true));
    t.message(launched("b1"));
    t.message(step("b1", 1, 10, 0));
    t.message(result);
    expect(t.backgroundWork).toBe(true);
    // Between turns, and in a later one, whose own events are left alone.
    for (const n of [2, 3]) {
      if (n === 3) t.beginTurn({ ...ref, runId: "run_2" as RunId });
      const work = t.message(step("b1", n, 10, 0)) as Update[];
      expect(work).toMatchObject([
        { runId: "run_1", nativeRef: "b1", status: "running", payload: { toolUses: n } },
      ]);
      // A step is told once it is over, whole.
      expect(t.message(answered(`b1-t${n}`, "b1"))).toMatchObject([
        {
          runId: "run_1",
          nativeRef: `b1-t${n}`,
          kind: "tool-call",
          status: "done",
          payload: { name: "Read" },
          parentNativeRef: "b1",
        },
      ]);
    }
    t.message(result);
    expect(t.endedAgent(ended("b1"))).toMatchObject({ id: "b1" });
    t.agentSpent("b1", { input: 900, cached: 0, output: 77 });
    expect(t.message(ended("b1"))).toMatchObject([
      {
        runId: "run_1",
        nativeRef: "b1",
        status: "done",
        payload: { result: "alpha beta", outputTokens: 77, toolUses: 3 },
      },
    ]);
    expect(t.backgroundWork).toBe(false);
    expect(t.message(step("b1", 4, 10, 0))).toEqual([]);
  });

  it("ends one left running with its process, and drops one whose turn was stopped", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(spawn("b1", true));
    t.message(launched("b1"));
    t.message(result);
    expect(t.exit("gone")).toMatchObject([{ nativeRef: "b1", status: "stopped" }]);
    expect(t.endLate()).toEqual([]);
    t.beginTurn({ ...ref, runId: "run_2" as RunId });
    t.message(spawn("b2", true));
    t.message(launched("b2"));
    t.markInterrupted();
    t.message(result);
    expect(t.backgroundWork).toBe(false);
    expect(t.message(ended("b2"))).toEqual([]);
  });
});

describe("run details for debug mode", () => {
  it("records which model answered, the credential, speed and timings on the usage item", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.setAccount({ email: "dev@example.test", subscriptionType: "max", extra: 7 });
    t.beginTurn({ runId: "run_1" as RunId, attempt: 1 });
    t.message({
      type: "system",
      subtype: "init",
      session_id: "sess-1",
      model: "claude-opus-4-7",
      apiKeySource: "none",
      claude_code_version: "2.1.0",
      fast_mode_state: "on",
      permissionMode: "default",
    });
    t.message({
      type: "assistant",
      uuid: "u1",
      message: {
        id: "m1",
        model: "claude-opus-4-7",
        content: [{ type: "text", text: "hello" }],
        usage: { input_tokens: 3, output_tokens: 4, service_tier: "standard" },
      },
      parent_tool_use_id: null,
    });
    t.message({
      type: "assistant",
      uuid: "sub-1",
      message: { id: "m2", model: "claude-haiku-4-5", content: [], usage: {} },
      parent_tool_use_id: "task_1",
    });
    const end = t.message({
      type: "result",
      subtype: "success",
      duration_ms: 1900,
      duration_api_ms: 1700,
      ttft_ms: 600,
      num_turns: 1,
      usage: {
        input_tokens: 3,
        cache_read_input_tokens: 18_000,
        cache_creation_input_tokens: 100,
        output_tokens: 4,
      },
    });
    const usage = end.find((e) => e.type === "item-updated" && e.kind === "usage");
    expect(usage).toMatchObject({
      payload: {
        inputTokens: 18_103,
        debug: {
          sessionModel: "claude-opus-4-7",
          models: ["claude-opus-4-7"],
          subagentModels: ["claude-haiku-4-5"],
          apiKeySource: "none",
          cliVersion: "2.1.0",
          fastMode: "on",
          permissionMode: "default",
          serviceTier: "standard",
          firstTokenMs: 600,
          turns: 1,
          newInputTokens: 3,
          cacheReadTokens: 18_000,
          cacheWriteTokens: 100,
          sessionId: "sess-1",
          account: { email: "dev@example.test", subscriptionType: "max" },
        },
      },
    });
  });

  it("starts each turn's list of models afresh and leaves out what was not reported", () => {
    const t = createTranslator({ cwd: "/workspace" });
    const said = (model: string) => ({
      type: "assistant",
      uuid: `u-${model}`,
      message: { id: `m-${model}`, model, content: [], usage: {} },
      parent_tool_use_id: null,
    });
    t.beginTurn({ runId: "run_1" as RunId, attempt: 1 });
    t.message(said("claude-opus-4-7"));
    t.message({ type: "result", subtype: "success", usage: {} });
    t.beginTurn({ runId: "run_2" as RunId, attempt: 1 });
    t.message(said("claude-sonnet-4-6"));
    const end = t.message({ type: "result", subtype: "success", usage: {} });
    const usage = end.find((e) => e.type === "item-updated" && e.kind === "usage");
    const debug = (usage as unknown as { payload: { debug: Record<string, unknown> } }).payload
      .debug;
    expect(debug.models).toEqual(["claude-sonnet-4-6"]);
    expect(Object.keys(debug)).not.toContain("account");
    expect(Object.keys(debug)).not.toContain("fastMode");
  });
});

describe("starting a turn", () => {
  const ref = { runId: "run_1" as RunId, attempt: 1 };
  const requesting = { type: "system", subtype: "status", status: "requesting" };
  const answered = {
    type: "stream_event",
    event: { type: "message_start", message: { id: "m1" } },
  };

  it("counts the turn as started, and connecting, once the CLI sends its first request", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    expect(t.message(requesting)).toEqual([
      { type: "turn-updated", phase: "started", ...ref },
      { type: "startup-updated", startup: "connecting", ...ref },
    ]);
  });

  it("leaves the connecting step when the model answers, before any text", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    // Other system traffic is not an answer.
    expect(t.message({ type: "system", subtype: "commands_changed" })).toEqual([]);
    expect(t.message(answered)).toEqual([{ type: "startup-updated", startup: null, ...ref }]);
    expect(t.message(answered)).toEqual([]);
  });

  it("treats only a turn's first request as startup: later ones are the model at work", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    t.message(answered);
    expect(t.message(requesting)).toEqual([]);
    // The next turn starts over.
    const next = { runId: "run_2" as RunId, attempt: 1 };
    t.beginTurn(next);
    expect(t.message(requesting)).toEqual([
      { type: "turn-updated", phase: "started", ...next },
      { type: "startup-updated", startup: "connecting", ...next },
    ]);
  });

  it("counts the turn as started when the model answers, for a CLI that reports no request", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    expect(t.message(answered)).toEqual([{ type: "turn-updated", phase: "started", ...ref }]);
  });

  it("ignores a request outside a turn", () => {
    const t = createTranslator({ cwd: "/workspace" });
    expect(t.message(requesting)).toEqual([]);
  });
});

describe("a turn's cost", () => {
  /** One turn that ends with the CLI's running total, and the cost reported for it. */
  const turnCost = (t: ReturnType<typeof createTranslator>, n: number, total: number) => {
    t.beginTurn({ runId: `run_${n}` as RunId, attempt: 1 });
    const end = t.message({ type: "result", subtype: "success", usage: {}, total_cost_usd: total });
    const usage = end.find((e) => e.type === "item-updated" && e.kind === "usage");
    return (usage as unknown as { payload: { costUsd: number } }).payload.costUsd;
  };

  it("is the difference between the CLI's running totals", () => {
    const t = createTranslator({ cwd: "/workspace" });
    expect(turnCost(t, 1, 0.5)).toBeCloseTo(0.5);
    expect(turnCost(t, 2, 0.75)).toBeCloseTo(0.25);
  });

  it("leaves out what a resumed conversation had cost before this process", () => {
    // The CLI restores the conversation's saved total, so its first total already holds it.
    const t = createTranslator({ cwd: "/workspace", restoredCostUsd: 38.28 });
    expect(turnCost(t, 1, 41.48)).toBeCloseTo(3.2);
    expect(turnCost(t, 2, 41.67)).toBeCloseTo(0.19);
  });

  it("takes a total below the last one as a count that started again", () => {
    const t = createTranslator({ cwd: "/workspace", restoredCostUsd: 38.28 });
    expect(turnCost(t, 1, 0.4)).toBeCloseTo(0.4);
    expect(turnCost(t, 2, 0.5)).toBeCloseTo(0.1);
  });
});

describe("output that shows nothing yet", () => {
  const ref = { runId: "run_1" as RunId, attempt: 1 };
  const stream = (event: Record<string, unknown>) => ({ type: "stream_event", event });

  it("a tool call being written, or thinking kept from view, counts as activity", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(stream({ type: "message_start", message: { id: "m1" } }));
    const tool = { type: "tool_use", id: "toolu_1", name: "Write", input: {} };
    expect(
      t.message(stream({ type: "content_block_start", index: 0, content_block: tool })),
    ).toEqual([]);
    const delta = (d: Record<string, unknown>) =>
      t.message(stream({ type: "content_block_delta", index: 0, delta: d }));
    expect(delta({ type: "input_json_delta", partial_json: '{"file_path":' })).toEqual([
      { type: "activity", ...ref },
    ]);
    expect(delta({ type: "signature_delta", signature: "abc" })).toEqual([
      { type: "activity", ...ref },
    ]);
    // A ping says the connection is up, not that the model is at work.
    expect(t.message(stream({ type: "ping" }))).toEqual([]);
  });
});

describe("compacting the conversation", () => {
  const ref = { runId: "run_1" as RunId, attempt: 1 };
  const requesting = { type: "system", subtype: "status", status: "requesting" };
  const compacting = { type: "system", subtype: "status", status: "compacting" };
  const idle = { type: "system", subtype: "status", status: null };
  const boundary = { type: "system", subtype: "compact_boundary", uuid: "c1" };
  const answered = {
    type: "stream_event",
    event: { type: "message_start", message: { id: "m1" } },
  };
  const marker = {
    type: "item-updated",
    ...ref,
    nativeRef: "c1",
    kind: "compaction",
    status: "done",
    payload: {},
  };

  it("says so while the CLI compacts before the turn's first answer, then connects again", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    expect(t.message(compacting)).toEqual([
      { type: "startup-updated", startup: "compacting", ...ref },
    ]);
    // The summary's own request and progress reports change nothing.
    expect(t.message(requesting)).toEqual([]);
    expect(t.message(compacting)).toEqual([]);
    expect(t.message(boundary)).toEqual([
      marker,
      { type: "startup-updated", startup: "connecting", ...ref },
    ]);
    expect(t.message(answered)).toEqual([{ type: "startup-updated", startup: null, ...ref }]);
  });

  it("starts the turn when the compaction is the first thing the CLI reports", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    expect(t.message(compacting)).toEqual([
      { type: "turn-updated", phase: "started", ...ref },
      { type: "startup-updated", startup: "compacting", ...ref },
    ]);
    expect(t.message(idle)).toEqual([{ type: "startup-updated", startup: "connecting", ...ref }]);
  });

  it("says so in the middle of a turn, and goes back to the model at work", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    t.message(answered);
    expect(t.message(compacting)).toEqual([
      { type: "startup-updated", startup: "compacting", ...ref },
    ]);
    expect(t.message(boundary)).toEqual([
      marker,
      { type: "startup-updated", startup: null, ...ref },
    ]);
    // Reported once: the status that follows the marker is not a second end.
    expect(t.message(idle)).toEqual([]);
  });

  it("follows the order CLI 2.1.340 sends: compacting, a cleared status, then the marker", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    t.message(answered);
    expect(t.message({ ...compacting, written_at: "2026-12-09T01:51:57.830Z" })).toEqual([
      { type: "startup-updated", startup: "compacting", ...ref },
    ]);
    expect(t.message({ ...idle, compact_result: "success" })).toEqual([
      { type: "startup-updated", startup: null, ...ref },
    ]);
    expect(
      t.message({ ...boundary, compact_metadata: { trigger: "manual", pre_tokens: 31054 } }),
    ).toEqual([marker]);
  });

  it("is over when the model answers, for a CLI that reports no end", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(requesting);
    t.message(answered);
    t.message(compacting);
    expect(t.message(answered)).toEqual([{ type: "startup-updated", startup: null, ...ref }]);
  });

  it("does not carry over to the next turn", () => {
    const t = createTranslator({ cwd: "/workspace" });
    t.beginTurn(ref);
    t.message(compacting);
    const next = { runId: "run_2" as RunId, attempt: 1 };
    t.beginTurn(next);
    expect(t.message(idle)).toEqual([]);
  });
});
