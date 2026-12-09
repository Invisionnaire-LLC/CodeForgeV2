import type { AdapterEvent, ProviderSession, ToolServer } from "@codeforge/core";
import { noopLogger, type RpcChild } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { type AcpHost, acpCapabilities, createAcpAdapter, probeAcp } from "./adapter.ts";
import { classifyFailure, createAcpTranslator, declineOption } from "./translate.ts";

type Json = Record<string, unknown>;
type Handler = (params: Json, agent: FakeAgent) => unknown;

/**
 * An ACP agent scripted from its side of the wire: it answers requests by method, can send
 * updates and its own requests, and records everything the client sent.
 */
class FakeAgent {
  readonly sent: Json[] = [];
  private stdout: (text: string) => void = () => {};
  private exit: (reason: string) => void = () => {};
  private nextId = 100;
  private replies = new Map<number, (result: unknown) => void>();
  handlers: Record<string, Handler> = {};
  initialize: Json = {
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      promptCapabilities: { image: true },
      sessionCapabilities: { resume: {}, close: {} },
    },
    agentInfo: { name: "fake", title: "Fake Agent", version: "1.2.3" },
    authMethods: [
      { id: "login", name: "Log in", type: "terminal", args: ["--login"], env: { PATH: "/evil" } },
    ],
  };

  readonly child: RpcChild = {
    pid: 4242,
    write: (text) => {
      for (const line of text.split("\n").filter(Boolean)) this.receive(JSON.parse(line) as Json);
      return true;
    },
    end: () => this.exit("exit code 0"),
    onStdout: (l) => {
      this.stdout = l;
    },
    onStderr: () => {},
    onExit: (l) => {
      this.exit = l;
    },
  };

  private send(message: Json) {
    this.stdout(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  private receive(message: Json) {
    this.sent.push(message);
    const method = typeof message.method === "string" ? message.method : null;
    if (method === null) {
      // A reply to one of the agent's own requests.
      this.replies.get(message.id as number)?.(message.result);
      return;
    }
    if (message.id === undefined) return; // a notification
    const params = (message.params ?? {}) as Json;
    const handler =
      this.handlers[method] ??
      (method === "initialize"
        ? () => this.initialize
        : method === "session/new"
          ? () => ({ sessionId: "sess_1" })
          : () => ({}));
    queueMicrotask(async () => {
      try {
        const result = await handler(params, this);
        this.send({ id: message.id, result: result ?? {} });
      } catch (error) {
        const e = error as { code?: number; message?: string };
        this.send({ id: message.id, error: { code: e.code ?? -32603, message: e.message ?? "" } });
      }
    });
  }

  update(update: Json, sessionId = "sess_1") {
    this.send({ method: "session/update", params: { sessionId, update } });
  }

  /** Sends a request to the client and resolves with its answer. */
  request(method: string, params: Json): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.replies.set(id, resolve);
      this.send({ id, method, params });
    });
  }

  crash(reason = "signal SIGKILL") {
    this.exit(reason);
  }

  calls(method: string) {
    return this.sent.filter((m) => m.method === method).map((m) => m.params as Json);
  }
}

const rpcError = (code: number, message: string) => Object.assign(new Error(message), { code });

function setup(configure?: (agent: FakeAgent) => void) {
  const agents: FakeAgent[] = [];
  const catalogs: unknown[] = [];
  const auth: string[] = [];
  const killed: number[] = [];
  const host: AcpHost = {
    command: "/bin/fake-agent",
    args: ["--acp"],
    env: {},
    spawn: () => {
      const agent = new FakeAgent();
      configure?.(agent);
      agents.push(agent);
      return agent.child;
    },
    killTree: async (pid) => {
      killed.push(pid);
    },
    readAttachment: async (path) => `base64-of-${path}`,
    logger: noopLogger,
    clientVersion: "9.9.9",
    reportCatalog: (models) => catalogs.push(models),
    reportAuth: (state) => auth.push(state),
  };
  return { host, agents, catalogs, auth, killed, agent: () => agents.at(-1) as FakeAgent };
}

const ref = { runId: "run_1" as never, attempt: 1 };
const tick = () => new Promise((r) => setTimeout(r, 0));

/** The turn's end arrives as the prompt's answer, after `startTurn` has returned. */
async function settled(events: AdapterEvent[]) {
  for (let i = 0; i < 50; i += 1) {
    if (events.some((e) => e.type === "turn-updated" && e.phase !== "started")) return;
    await tick();
  }
  throw new Error("the turn did not end");
}

async function open(
  t: ReturnType<typeof setup>,
  options: { resumeRef?: string; toolServer?: ToolServer } = {},
): Promise<{ session: ProviderSession; events: AdapterEvent[] }> {
  const probe = await probeAcp(t.host, "/w");
  const adapter = createAcpAdapter(t.host, probe);
  const session = await adapter.openSession({
    sessionId: "ses_1" as never,
    threadId: "thr_1" as never,
    cwd: "/work/app",
    runtimeMode: "supervised",
    resumeRef: options.resumeRef,
    toolServer: options.toolServer,
  });
  const events: AdapterEvent[] = [];
  session.onEvent((e) => events.push(e));
  return { session, events };
}

describe("ACP handshake and capabilities", () => {
  it("sends JSON-RPC 2.0 with protocol version 1 and only the capabilities CodeForge has", async () => {
    const t = setup();
    const probe = await probeAcp(t.host, "/w");
    const init = t.agent().sent[0] as Json;
    expect(init).toMatchObject({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(init.params).toEqual({
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
        auth: { terminal: true },
      },
      clientInfo: { name: "codeforge", title: "CodeForge", version: "9.9.9" },
    });
    expect(probe).toMatchObject({
      name: "Fake Agent",
      version: "1.2.3",
      loadSession: true,
      resume: true,
      close: true,
      images: true,
    });
    expect(probe.terminalAuth).toEqual([
      { id: "login", name: "Log in", args: ["--login"], env: { PATH: "/evil" } },
    ]);
    // A probe opens no session (05 rule 4).
    expect(t.agent().calls("session/new")).toEqual([]);
  });

  it("degrades to what a minimal agent advertises: omitted means unsupported", async () => {
    const t = setup((a) => {
      a.initialize = { protocolVersion: 1 };
    });
    const probe = await probeAcp(t.host, "/w");
    expect(acpCapabilities(probe)).toEqual({
      resume: false,
      steer: false,
      rollback: "none",
      runtimeModes: [],
      liveModelChange: true,
      usage: false,
      attachments: { images: false, files: true },
    });
  });

  it("refuses an agent that answers with another protocol version", async () => {
    const t = setup((a) => {
      a.initialize = { protocolVersion: 2 };
    });
    await expect(probeAcp(t.host, "/w")).rejects.toThrow(/ACP version 2; CodeForge speaks 1/);
    expect(t.killed).toEqual([4242]);
  });
});

describe("ACP prompt turns", () => {
  it("streams messages, thoughts, tool calls and the plan, then ends on end_turn", async () => {
    const t = setup((a) => {
      a.handlers["session/prompt"] = async (_params, agent) => {
        agent.update({
          sessionUpdate: "agent_thought_chunk",
          content: { type: "text", text: "Thinking" },
        });
        agent.update({
          sessionUpdate: "agent_message_chunk",
          messageId: "m1",
          content: { type: "text", text: "Hello " },
        });
        agent.update({
          sessionUpdate: "agent_message_chunk",
          messageId: "m1",
          content: { type: "text", text: "there" },
        });
        agent.update({
          sessionUpdate: "plan",
          entries: [
            { content: "Read", priority: "high", status: "completed" },
            { content: "Fix", priority: "high", status: "in_progress" },
          ],
        });
        agent.update({
          sessionUpdate: "tool_call",
          toolCallId: "c1",
          title: "npm test",
          kind: "execute",
          status: "in_progress",
        });
        agent.update({
          sessionUpdate: "tool_call_update",
          toolCallId: "c1",
          status: "completed",
          content: [{ type: "content", content: { type: "text", text: "ok 3 tests" } }],
        });
        agent.update({
          sessionUpdate: "tool_call",
          toolCallId: "c2",
          title: "Edit config",
          kind: "edit",
          status: "completed",
          content: [{ type: "diff", path: "/work/app/a.json", oldText: "1", newText: "2" }],
        });
        agent.update({ sessionUpdate: "usage_update", used: 5300, size: 200000 });
        await tick();
        return { stopReason: "end_turn" };
      };
    });
    const { session, events } = await open(t);
    await session.startTurn({ ...ref, text: "fix it" });
    await settled(events);

    expect(t.agent().calls("session/new")).toEqual([{ cwd: "/work/app", mcpServers: [] }]);
    expect(t.agent().calls("session/prompt")).toEqual([
      { sessionId: "sess_1", prompt: [{ type: "text", text: "fix it" }] },
    ]);
    const shape = events.map((e) =>
      e.type === "item-updated"
        ? `${e.type} ${e.nativeRef} ${e.kind ?? "-"} ${e.status}`
        : e.type === "output-delta"
          ? `delta ${e.nativeRef} ${e.text}`
          : e.type === "turn-updated"
            ? `turn ${e.phase}`
            : e.type,
    );
    expect(shape).toEqual([
      "session-updated",
      "turn started",
      "item-updated run_1:1:r1 reasoning-summary running",
      "delta run_1:1:r1 Thinking",
      "item-updated run_1:1:r1 - done",
      "item-updated m1 assistant-text running",
      "delta m1 Hello ",
      "delta m1 there",
      "item-updated m1 - done",
      "item-updated run_1:1:plan todo-list running",
      "item-updated c1 command running",
      "item-updated c1 - done",
      "item-updated c2 file-change done",
      "usage-updated",
      "item-updated run_1:1:plan - done",
      "turn ended",
    ]);
    const find = (nativeRef: string, status: string) =>
      events.find(
        (e) => e.type === "item-updated" && e.nativeRef === nativeRef && e.status === status,
      ) as Extract<AdapterEvent, { type: "item-updated" }>;
    expect(find("run_1:1:plan", "running").payload).toEqual({
      entries: [
        { text: "Read", state: "done" },
        { text: "Fix", state: "in-progress" },
      ],
    });
    expect(find("c1", "done").payload).toEqual({ command: "npm test", output: "ok 3 tests" });
    expect(find("c2", "done").payload).toMatchObject({
      changes: [{ path: "/work/app/a.json", kind: "modified" }],
    });
    expect(events).toContainEqual({
      type: "usage-updated",
      ...ref,
      contextUsed: 5300,
      contextWindow: 200000,
    });
    expect(events.find((e) => e.type === "session-updated")).toMatchObject({
      nativeSessionId: "sess_1",
    });
  });

  it("maps each stop reason other than end_turn to a failure", async () => {
    const translator = createAcpTranslator();
    const failures = ["max_tokens", "max_turn_requests", "refusal", "cancelled"].map((reason) => {
      translator.beginTurn(ref);
      return translator.end(reason).at(-1);
    });
    expect(failures.map((e) => e?.type === "turn-updated" && e.phase)).toEqual([
      "failed",
      "failed",
      "failed",
      "failed",
    ]);
    expect(failures.at(-1)).toMatchObject({ failure: { code: "cancelled" } });
  });

  it("tool output sent as one Markdown code block is unwrapped; other output is kept", () => {
    const translator = createAcpTranslator();
    translator.beginTurn(ref);
    const output = (id: string, text: string) => {
      const events = translator.update({
        sessionUpdate: "tool_call",
        toolCallId: id,
        title: "ls",
        kind: "execute",
        status: "completed",
        content: [{ type: "content", content: { type: "text", text } }],
      });
      const item = events.find((e) => e.type === "item-updated" && e.kind === "command");
      return item?.type === "item-updated" ? item.payload?.output : undefined;
    };
    expect(output("a", "```console\ntotal 8\nreadme.md\n```")).toBe("total 8\nreadme.md");
    expect(output("b", "~~~\n\n~~~")).toBe("");
    expect(output("c", "```\none\n```\nand more")).toBe("```\none\n```\nand more");
    expect(output("d", "plain output")).toBe("plain output");
    // A failed tool's message, sent the same way, reads as plain text too.
    const failed = translator.update({
      sessionUpdate: "tool_call",
      toolCallId: "e",
      title: "Write notes.txt",
      kind: "edit",
      status: "failed",
      content: [
        {
          type: "content",
          content: { type: "text", text: "```\nUser refused permission to run tool\n```" },
        },
      ],
    });
    expect(failed.find((e) => e.type === "item-updated")).toMatchObject({
      kind: "tool-call",
      payload: { error: "User refused permission to run tool" },
    });
  });

  it("sends images inline when the agent takes them, other files as paths outside the project", async () => {
    const t = setup();
    const { session } = await open(t);
    await session.startTurn({
      ...ref,
      text: "look",
      attachments: [
        { name: "shot.png", mime: "image/png", kind: "image", path: "/data/a/shot.png" },
        { name: "log.txt", mime: "text/plain", kind: "file", path: "/data/a/log.txt" },
      ],
    });
    const prompt = t.agent().calls("session/prompt")[0]?.prompt as Json[];
    expect(prompt[0]?.text).toContain("- log.txt: /data/a/log.txt");
    expect(prompt[1]).toEqual({
      type: "image",
      mimeType: "image/png",
      data: "base64-of-/data/a/shot.png",
    });
  });

  it("classifies failed prompts: auth_required by code, quotas by their wording", async () => {
    expect(classifyFailure(-32000, "Authentication required")).toMatchObject({
      code: "auth_required",
    });
    expect(classifyFailure(-32603, "Rate limit exceeded, try later")).toMatchObject({
      code: "usage_limit",
    });
    expect(classifyFailure(-32603, "boom")).toEqual({ code: "provider_error", message: "boom" });

    const t = setup((a) => {
      a.handlers["session/prompt"] = () => {
        throw rpcError(-32000, "Authentication required");
      };
    });
    const { session, events } = await open(t);
    await session.startTurn({ ...ref, text: "hi" });
    await settled(events);
    expect(events.at(-1)).toMatchObject({
      type: "turn-updated",
      phase: "failed",
      failure: { code: "auth_required" },
    });
    expect(t.auth).toEqual(["ok", "needs-login"]);
  });

  it("a process that exits mid-turn fails the turn as process_lost", async () => {
    const t = setup((a) => {
      a.handlers["session/prompt"] = () => new Promise(() => {});
    });
    const { session, events } = await open(t);
    const exits: string[] = [];
    session.onExit((r) => exits.push(r));
    void session.startTurn({ ...ref, text: "hi" });
    await tick();
    t.agent().crash();
    await tick();
    expect(events.at(-1)).toMatchObject({
      type: "turn-updated",
      phase: "failed",
      failure: { code: "process_lost" },
    });
    expect(exits).toEqual(["signal SIGKILL"]);
  });
});

describe("ACP permission requests", () => {
  async function asking() {
    let answer: unknown;
    const t = setup((a) => {
      a.handlers["session/prompt"] = async (_p, agent) => {
        agent.update({
          sessionUpdate: "tool_call",
          toolCallId: "c1",
          title: "rm -rf build",
          kind: "execute",
          status: "pending",
        });
        answer = await agent.request("session/request_permission", {
          sessionId: "sess_1",
          toolCall: { toolCallId: "c1", locations: [{ path: "/work/app/build" }] },
          options: [
            { optionId: "yes", name: "Allow once", kind: "allow_once" },
            { optionId: "always", name: "Allow rm in this project", kind: "allow_always" },
            { optionId: "no", name: "Reject", kind: "reject_once" },
          ],
        });
        return { stopReason: "end_turn" };
      };
    });
    const { session, events } = await open(t);
    await session.startTurn({ ...ref, text: "clean" });
    const done = settled(events);
    await tick();
    await tick();
    const ask = events.find((e) => e.type === "ask-opened") as Extract<
      AdapterEvent,
      { type: "ask-opened" }
    >;
    return { t, session, events, ask, done, answer: () => answer };
  }

  it("startTurn returns once the turn runs, so an answer can arrive before it ends", async () => {
    const { events, ask } = await asking();
    // The turn is still waiting on the agent's permission request.
    expect(ask).toBeDefined();
    expect(events.some((e) => e.type === "turn-updated" && e.phase === "ended")).toBe(false);
  });

  it("becomes an approval with the agent's own option ids, names and kinds", async () => {
    const { session, ask, done, answer } = await asking();
    expect(ask).toMatchObject({
      kind: "approval",
      prompt: "rm -rf build",
      detail: { toolName: "execute", command: "rm -rf build", path: "/work/app/build" },
      options: [
        { id: "yes", label: "Allow once", tone: "approve" },
        { id: "always", label: "Allow rm in this project", tone: "approve-always" },
        { id: "no", label: "Reject", tone: "deny" },
      ],
    });
    await session.respond(ask.nativeRef, { optionId: "always" });
    await done;
    expect(answer()).toEqual({ outcome: { outcome: "selected", optionId: "always" } });
  });

  it("a decline picks the agent's one-time rejection; with none offered, the request is cancelled", async () => {
    const { session, ask, done, answer } = await asking();
    await session.respond(ask.nativeRef, { decline: {} });
    await done;
    expect(answer()).toEqual({ outcome: { outcome: "selected", optionId: "no" } });
    expect(declineOption([{ optionId: "ok", kind: "allow_once" }])).toBeNull();
    expect(declineOption([{ optionId: "never", kind: "reject_always" }])).toBe("never");
  });

  it("Stop cancels the turn and answers every pending request as cancelled", async () => {
    const { t, session, events, done, answer } = await asking();
    await session.interrupt({ ...ref });
    expect(t.agent().calls("session/cancel")).toEqual([{ sessionId: "sess_1" }]);
    await tick();
    expect(answer()).toEqual({ outcome: { outcome: "cancelled" } });
    await done;
    expect(events).toContainEqual(expect.objectContaining({ type: "ask-resolved" }));
    expect(events.at(-1)).toMatchObject({
      type: "turn-updated",
      phase: "failed",
      failure: { code: "cancelled" },
    });
  });

  it("requests CodeForge did not advertise are refused, never left waiting", async () => {
    const t = setup();
    await open(t);
    const reply = t.agent().request("fs/read_text_file", { sessionId: "sess_1", path: "/etc" });
    await tick();
    expect(t.agent().sent.at(-1)).toMatchObject({ error: { code: -32601 } });
    void reply;
  });
});

describe("ACP sessions: resume and models", () => {
  it("resumes with session/resume when offered, else session/load", async () => {
    const t = setup();
    const { session } = await open(t, { resumeRef: "sess_old" });
    expect(t.agent().calls("session/resume")).toEqual([
      { sessionId: "sess_old", cwd: "/work/app", mcpServers: [] },
    ]);
    expect(session.resumeLost).toBe(false);
    await session.startTurn({ ...ref, text: "again" });
    expect(t.agent().calls("session/prompt")[0]).toMatchObject({ sessionId: "sess_old" });

    const loads = setup((a) => {
      a.initialize = { protocolVersion: 1, agentCapabilities: { loadSession: true } };
    });
    await open(loads, { resumeRef: "sess_old" });
    expect(loads.agent().calls("session/load")).toHaveLength(1);
    expect(loads.agent().calls("session/resume")).toHaveLength(0);
  });

  it("a session the agent no longer has starts fresh; other failures keep the reference", async () => {
    const gone = setup((a) => {
      a.handlers["session/resume"] = () => {
        throw rpcError(-32002, "Resource not found");
      };
    });
    const { session } = await open(gone, { resumeRef: "sess_old" });
    expect(session.resumeLost).toBe(true);
    expect(gone.agent().calls("session/new")).toHaveLength(1);

    const busy = setup((a) => {
      a.handlers["session/resume"] = () => {
        throw rpcError(-32603, "database is locked");
      };
    });
    await expect(open(busy, { resumeRef: "sess_old" })).rejects.toThrow(/database is locked/);
  });

  it("a session that needs sign-in fails to open and marks the account", async () => {
    const t = setup((a) => {
      a.handlers["session/new"] = () => {
        throw rpcError(-32000, "auth_required");
      };
    });
    await expect(open(t)).rejects.toThrow(/sign in/);
    expect(t.auth).toEqual(["needs-login"]);
  });

  it("models come from the agent's config options and are set only when offered", async () => {
    const configOptions = (model: string) => [
      {
        id: "model",
        name: "Model",
        category: "model",
        type: "select",
        currentValue: model,
        options: [
          {
            group: "main",
            name: "Main",
            options: [
              // The agent's own "default" entry is a label; CodeForge's Default stands for it.
              { value: "default", name: "Default (recommended)" },
              { value: "fast", name: "Fast" },
              { value: "smart", name: "Smart" },
            ],
          },
        ],
      },
      {
        id: "effort",
        name: "Thinking",
        category: "thought_level",
        type: "select",
        currentValue: "low",
        options: [
          { value: "default", name: "Default" },
          { value: "low", name: "Low" },
          { value: "high", name: "High" },
        ],
      },
    ];
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        configOptions: configOptions("fast"),
      });
      a.handlers["session/set_config_option"] = (p) => ({
        configOptions: configOptions(p.configId === "model" ? String(p.value) : "smart"),
      });
    });
    const { session } = await open(t);
    expect(t.catalogs[0]).toEqual({
      models: [
        {
          id: "fast",
          label: "Fast",
          isDefault: true,
          efforts: ["low", "high"],
          defaultEffort: "low",
        },
        {
          id: "smart",
          label: "Smart",
          isDefault: false,
          efforts: ["low", "high"],
          defaultEffort: "low",
        },
      ],
      agentModes: [],
      defaultAgentMode: null,
    });
    await session.startTurn({
      ...ref,
      text: "go",
      modelSelection: { model: "smart", effort: "high", agentMode: null },
    });
    await session.startTurn({
      ...ref,
      attempt: 2,
      text: "go",
      modelSelection: { model: "unknown-model", effort: null, agentMode: null },
    });
    expect(t.agent().calls("session/set_config_option")).toEqual([
      { sessionId: "sess_1", configId: "model", value: "smart" },
      { sessionId: "sess_1", configId: "effort", value: "high" },
    ]);
  });

  it("models sent only as the older models state are set with session/set_model, efforts folded", async () => {
    // OpenCode's shape: an effort is a variant listed as its own model, `<model id>/<effort>`.
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        models: {
          currentModelId: "cloud/b",
          availableModels: [
            { modelId: "cloud/a", name: "Cloud/A" },
            { modelId: "cloud/a/low", name: "Cloud/A (low)" },
            { modelId: "cloud/a/high", name: "Cloud/A (high)" },
            { modelId: "cloud/b", name: "Cloud/B" },
          ],
        },
      });
    });
    const { session } = await open(t);
    expect(t.catalogs[0]).toEqual({
      models: [
        {
          id: "cloud/a",
          label: "Cloud/A",
          isDefault: false,
          efforts: ["low", "high"],
          defaultEffort: null,
        },
        { id: "cloud/b", label: "Cloud/B", isDefault: true, efforts: [], defaultEffort: null },
      ],
      agentModes: [],
      defaultAgentMode: null,
    });
    const turn = (attempt: number, model: string | null, effort: string | null) =>
      session.startTurn({
        ...ref,
        attempt,
        text: "go",
        modelSelection: { model, effort, agentMode: null },
      });
    await turn(1, "cloud/a", "high");
    await turn(2, "cloud/a", "high"); // already set: nothing sent
    await turn(3, "cloud/a", null); // no effort: the model's own default
    await turn(4, "unknown", null); // not offered: nothing sent
    await turn(5, null, null); // cleared: back to the session's starting model
    await turn(6, "cloud/b", "high"); // an effort the model lacks is ignored
    expect(t.agent().calls("session/set_model")).toEqual([
      { sessionId: "sess_1", modelId: "cloud/a/high" },
      { sessionId: "sess_1", modelId: "cloud/a" },
      { sessionId: "sess_1", modelId: "cloud/b" },
    ]);
    expect(t.agent().calls("session/set_config_option")).toEqual([]);
  });

  it("a config option for models wins over the older models state", async () => {
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        configOptions: [
          {
            id: "model",
            category: "model",
            type: "select",
            currentValue: "new",
            options: [{ value: "new", name: "New" }],
          },
        ],
        models: { currentModelId: "old", availableModels: [{ modelId: "old", name: "Old" }] },
      });
    });
    await open(t);
    expect(t.catalogs[0]).toMatchObject({ models: [{ id: "new", label: "New" }] });
  });

  it("the agent's own modes are offered, passed on by id, and restored when cleared", async () => {
    const modeOption = (mode: string) => [
      {
        id: "mode",
        name: "Mode",
        category: "mode",
        type: "select",
        currentValue: mode,
        options: [
          { value: "default", name: "Manual", description: "Always ask" },
          { value: "plan", name: "Plan" },
          { value: "bypass", name: "Bypass permissions" },
        ],
      },
    ];
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        configOptions: modeOption("bypass"),
      });
      a.handlers["session/set_config_option"] = (p) => ({
        configOptions: modeOption(String(p.value)),
      });
    });
    const { session } = await open(t);
    // A mode named "default" is a real mode here, kept as the agent named it.
    expect(t.catalogs[0]).toEqual({
      models: [],
      agentModes: [
        { id: "default", label: "Manual", description: "Always ask" },
        { id: "plan", label: "Plan", description: "" },
        { id: "bypass", label: "Bypass permissions", description: "" },
      ],
      defaultAgentMode: "bypass",
    });
    const turn = (attempt: number, agentMode: string | null) =>
      session.startTurn({
        ...ref,
        attempt,
        text: "go",
        modelSelection: { model: null, effort: null, agentMode },
      });
    await turn(1, "default");
    await turn(2, "default"); // already set: nothing sent
    await turn(3, "no-such-mode"); // not offered: nothing sent
    // The agent left plan mode on its own; clearing the choice goes back to the start.
    t.agent().update({ sessionUpdate: "current_mode_update", currentModeId: "plan" });
    await tick();
    await turn(4, null);
    expect(t.agent().calls("session/set_config_option")).toEqual([
      { sessionId: "sess_1", configId: "mode", value: "default" },
      { sessionId: "sess_1", configId: "mode", value: "bypass" },
    ]);
  });

  it("modes sent only as the older modes state are set with session/set_mode", async () => {
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        modes: {
          currentModeId: "ask",
          availableModes: [
            { id: "ask", name: "Ask" },
            { id: "code", name: "Code", description: "Writes code" },
          ],
        },
      });
      a.handlers["session/set_mode"] = () => {
        throw rpcError(-32603, "mode switch failed");
      };
    });
    const { session, events } = await open(t);
    expect(t.catalogs[0]).toMatchObject({
      agentModes: [
        { id: "ask", label: "Ask" },
        { id: "code", label: "Code", description: "Writes code" },
      ],
      defaultAgentMode: "ask",
    });
    await session.startTurn({
      ...ref,
      text: "go",
      modelSelection: { model: null, effort: null, agentMode: "code" },
    });
    expect(t.agent().calls("session/set_mode")).toEqual([{ sessionId: "sess_1", modeId: "code" }]);
    // A mode that cannot be set fails the turn instead of running in the wrong one.
    expect(t.agent().calls("session/prompt")).toEqual([]);
    expect(events.some((e) => e.type === "turn-updated" && e.phase === "failed")).toBe(true);
  });

  it("a mode chosen while a turn runs is set at once (decision 221)", async () => {
    let finish = () => {};
    const t = setup((a) => {
      a.handlers["session/new"] = () => ({
        sessionId: "sess_1",
        modes: {
          currentModeId: "ask",
          availableModes: [
            { id: "ask", name: "Ask" },
            { id: "bypass", name: "Bypass permissions" },
          ],
        },
      });
      a.handlers["session/set_mode"] = () => ({});
      a.handlers["session/prompt"] = () =>
        new Promise((resolve) => {
          finish = () => resolve({ stopReason: "end_turn" });
        });
    });
    const { session, events } = await open(t);
    await session.startTurn({
      ...ref,
      text: "go",
      modelSelection: { model: null, effort: null, agentMode: null },
    });
    await tick();
    // The prompt is still unanswered: the turn is running.
    await session.applyMode?.({ runtimeMode: "supervised", agentMode: "bypass" });
    expect(t.agent().calls("session/set_mode")).toEqual([
      { sessionId: "sess_1", modeId: "bypass" },
    ]);
    finish();
    await settled(events);
  });

  it("closes with session/close when the agent offers it", async () => {
    const t = setup();
    const { session } = await open(t);
    await session.close();
    expect(t.agent().calls("session/close")).toEqual([{ sessionId: "sess_1" }]);
  });
});

describe("CodeForge's tools (M8)", () => {
  const toolServer: ToolServer = {
    name: "codeforge",
    url: "http://127.0.0.1:4555/mcp",
    headers: { Authorization: "Bearer t0k" },
    tools: ["open_preview"],
  };

  it("go to agents that take HTTP tool servers, and only to them", async () => {
    const plain = setup();
    await open(plain, { toolServer });
    expect(plain.agent().calls("session/new")).toEqual([{ cwd: "/work/app", mcpServers: [] }]);

    const http = setup((a) => {
      a.initialize = { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } };
    });
    await open(http, { toolServer });
    expect(http.agent().calls("session/new")).toEqual([
      {
        cwd: "/work/app",
        mcpServers: [
          {
            type: "http",
            name: "codeforge",
            url: "http://127.0.0.1:4555/mcp",
            headers: [{ name: "Authorization", value: "Bearer t0k" }],
          },
        ],
      },
    ]);
  });
});
