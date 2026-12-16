import type { AdapterEvent, ReportedImage } from "@codeforge/core";
import { createRpc, noopLogger, type RpcChild, RpcClosed } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { type CodexHost, createCodexAdapter, probeCodex } from "./adapter.ts";
import { capOutput, classifyError, createCodexTranslator, unaskedAnswer } from "./translate.ts";

const ref = { runId: "run_1" as never, attempt: 1 };

function fakeChild() {
  const written: string[] = [];
  let stdout: (t: string) => void = () => {};
  let exit: (r: string) => void = () => {};
  const child: RpcChild = {
    pid: 1,
    write: (t) => {
      written.push(t);
      return true;
    },
    end: () => {},
    onStdout: (l) => {
      stdout = l;
    },
    onStderr: () => {},
    onExit: (l) => {
      exit = l;
    },
  };
  return { child, written, push: (t: string) => stdout(t), exit: (r: string) => exit(r) };
}

describe("JSON-RPC client", () => {
  it("frames requests without a jsonrpc field and matches replies by id, across chunk splits", async () => {
    const f = fakeChild();
    const rpc = createRpc(f.child, noopLogger, { name: "codex", versionField: false });
    const a = rpc.request("thread/start", { cwd: "/w" });
    const b = rpc.request("model/list", {});
    expect(JSON.parse(f.written[0] ?? "")).toEqual({
      id: 1,
      method: "thread/start",
      params: { cwd: "/w" },
    });
    // Out of order, split mid-line, with a multi-byte character.
    f.push('{"id":2,"result":{"data":["é"]}}\n{"id":1,"res');
    f.push('ult":{"thread":{"id":"t1"}}}\n');
    expect(await a).toEqual({ thread: { id: "t1" } });
    expect(await b).toEqual({ data: ["é"] });
  });

  it("rejects every pending request at once when the process exits", async () => {
    const f = fakeChild();
    const rpc = createRpc(f.child, noopLogger, { name: "codex", versionField: false });
    const pending = [rpc.request("a", {}), rpc.request("b", {})];
    f.exit("exit code 1");
    for (const p of pending) await expect(p).rejects.toBeInstanceOf(RpcClosed);
    await expect(rpc.request("c", {})).rejects.toBeInstanceOf(RpcClosed);
  });

  it("routes notifications and server requests; skips garbage", () => {
    const f = fakeChild();
    const rpc = createRpc(f.child, noopLogger, { name: "codex", versionField: false });
    const notes: string[] = [];
    const requests: string[] = [];
    rpc.onNotification((m) => notes.push(m));
    rpc.onRequest((id, m) => requests.push(`${id}:${m}`));
    f.push(
      'not json\n{"method":"turn/started","params":{}}\n{"id":"r9","method":"item/fileChange/requestApproval","params":{}}\n',
    );
    expect(notes).toEqual(["turn/started"]);
    expect(requests).toEqual(["r9:item/fileChange/requestApproval"]);
    rpc.respond("r9", { decision: "accept" });
    expect(JSON.parse(f.written.at(-1) ?? "")).toEqual({
      id: "r9",
      result: { decision: "accept" },
    });
  });
});

describe("a mode chosen while a turn runs (decision 221)", () => {
  const command = "item/commandExecution/requestApproval";
  const change = "item/fileChange/requestApproval";

  it("full access grants what a stricter turn still asks approval for", () => {
    expect(unaskedAnswer("full-access", "supervised", command, {})).toEqual({
      decision: "accept",
    });
    expect(unaskedAnswer("full-access", "auto-edit", change, {})).toEqual({ decision: "accept" });
    expect(
      unaskedAnswer("full-access", "supervised", "item/permissions/requestApproval", {
        permissions: { network: { enabled: true }, fileSystem: null },
      }),
    ).toEqual({ permissions: { network: { enabled: true } }, scope: "turn" });
  });

  it("a question or a tool server's request still goes to the user", () => {
    expect(unaskedAnswer("full-access", "supervised", "item/tool/requestUserInput", {})).toBeNull();
    expect(
      unaskedAnswer("full-access", "supervised", "mcpServer/elicitation/request", {}),
    ).toBeNull();
  });

  it("below full access, and in the mode the turn started with, Codex's own asks stand", () => {
    expect(unaskedAnswer("auto-edit", "supervised", change, {})).toBeNull();
    expect(unaskedAnswer("supervised", "supervised", command, {})).toBeNull();
    expect(unaskedAnswer("full-access", "full-access", command, {})).toBeNull();
  });
});

describe("subagents (decision 333)", () => {
  const CHILD = "child-1";
  type Update = { nativeRef: string; status: string; payload?: Record<string, unknown> };
  const last = (events: unknown[], prefix = `agent:${CHILD}`) =>
    (events as Update[]).filter((e) => e.nativeRef?.startsWith(prefix)).at(-1);
  const activity = (kind: string, id = `act-${kind}`) => ({
    turnId: "tu1",
    item: {
      type: "subAgentActivity",
      id,
      kind,
      model: kind === "started" ? "gpt-6" : null,
      agentThreadId: CHILD,
      agentPath: "/root/read_file",
    },
  });
  const spent = (input: number, output: number, lastInput = input, lastOutput = output) => ({
    tokenUsage: {
      total: { inputTokens: input, cachedInputTokens: 10, outputTokens: output },
      last: { inputTokens: lastInput, cachedInputTokens: 10, outputTokens: lastOutput },
    },
  });
  const begin = () => {
    const t = createCodexTranslator();
    t.beginTurn(ref);
    t.notification("turn/started", { turn: { id: "tu1" } });
    return t;
  };
  const says = (text: string) => ({ item: { type: "agentMessage", id: "m1", text } });
  const runs = (status: string) => ({
    item: { type: "commandExecution", id: "c1", command: "cat a.txt", status },
  });

  it("shows one that started, works in its own thread and reports", () => {
    const t = begin();
    expect(t.notification("item/started", activity("started"))).toMatchObject([
      {
        kind: "subagent",
        status: "running",
        nativeRef: `agent:${CHILD}:1`,
        payload: { label: "Read file", model: "gpt-6" },
      },
    ]);
    // Being started is all that item says: its end does not end the subagent.
    expect(t.notification("item/completed", activity("started"))).toEqual([]);
    expect(t.agentNotification(CHILD, "turn/started", {})).toEqual([]);
    const work = [
      ...t.agentNotification(CHILD, "item/started", runs("inProgress")),
      ...t.agentNotification(CHILD, "item/completed", runs("completed")),
    ];
    expect(last(work, `${CHILD}:c1`)).toMatchObject({
      kind: "command",
      status: "done",
      parentNativeRef: `agent:${CHILD}:1`,
    });
    expect(last(work)?.payload).toMatchObject({ toolUses: 1 });
    expect(
      last(t.agentNotification(CHILD, "thread/tokenUsage/updated", spent(100, 5)))?.payload,
    ).toMatchObject({ inputTokens: 100, cachedTokens: 10, outputTokens: 5 });
    t.agentNotification(CHILD, "item/completed", says("alpha beta"));
    expect(last(t.notification("item/started", activity("completed")))).toMatchObject({
      status: "done",
      payload: { result: "alpha beta", inputTokens: 100 },
    });
    // The child's own turn ends right after; its row has ended already.
    expect(t.agentNotification(CHILD, "turn/completed", { turn: { status: "completed" } })).toEqual(
      [],
    );
  });

  it("given more work, it gets another row with only that run's tokens", () => {
    const t = begin();
    t.notification("item/started", activity("started"));
    t.agentNotification(CHILD, "thread/tokenUsage/updated", spent(100, 5));
    t.agentNotification(CHILD, "turn/completed", { turn: { status: "completed" } });
    expect(last(t.agentNotification(CHILD, "turn/started", {}))).toMatchObject({
      nativeRef: `agent:${CHILD}:2`,
      status: "running",
    });
    expect(
      last(t.agentNotification(CHILD, "thread/tokenUsage/updated", spent(250, 9, 150, 4)))?.payload,
    ).toMatchObject({ inputTokens: 150, outputTokens: 4 });
  });

  it("says how full a subagent's context is", () => {
    const t = begin();
    t.notification("item/started", activity("started"));
    const tokenUsage = {
      total: { inputTokens: 900, outputTokens: 40 },
      last: { inputTokens: 400, outputTokens: 20, totalTokens: 420 },
      modelContextWindow: 258_400,
    };
    expect(
      last(t.agentNotification(CHILD, "thread/tokenUsage/updated", { tokenUsage }))?.payload,
    ).toMatchObject({ contextUsed: 420, contextWindow: 258_400 });
  });

  it("leaves out what a forked thread took over from its parent", () => {
    const t = begin();
    t.notification("item/started", activity("started"));
    expect(
      last(t.agentNotification(CHILD, "thread/tokenUsage/updated", spent(5100, 305, 100, 5)))
        ?.payload,
    ).toMatchObject({ inputTokens: 100, outputTokens: 5 });
  });

  it("adds no rows for waiting on, listing or messaging subagents", () => {
    const t = begin();
    for (const tool of ["wait", "listAgents", "sendMessage"]) {
      const item = { type: "collabAgentToolCall", id: tool, tool, status: "completed" };
      expect(t.notification("item/completed", { turnId: "tu1", item })).toEqual([]);
    }
  });

  it("reads the older form, where the call itself names the threads and their states", () => {
    const t = begin();
    const item = {
      type: "collabAgentToolCall",
      id: "s1",
      tool: "spawnAgent",
      status: "completed",
      prompt: "Read a.txt\nand report",
      receiverThreadIds: [CHILD],
      agentsStates: { [CHILD]: { status: "running", message: null } },
    };
    expect(last(t.notification("item/completed", { turnId: "tu1", item }))).toMatchObject({
      status: "running",
      payload: { label: "Read a.txt", prompt: "Read a.txt\nand report" },
    });
    const wait = {
      ...item,
      id: "w1",
      tool: "wait",
      agentsStates: { [CHILD]: { status: "errored", message: "No room" } },
    };
    expect(last(t.notification("item/completed", { turnId: "tu1", item: wait }))).toMatchObject({
      status: "failed",
      payload: { error: "No room" },
    });
  });

  it("follows one left running when the turn ends first to its end", () => {
    const t = begin();
    t.notification("item/started", activity("started"));
    const end = t.notification("turn/completed", { turn: { id: "tu1", status: "completed" } });
    expect(last(end)).toMatchObject({ status: "stopped", payload: { leftRunning: true } });
    expect(end.at(-1)).toMatchObject({ phase: "ended" });
    expect(t.backgroundWork).toBe(true);
    const own = { runId: ref.runId, nativeRef: `agent:${CHILD}:1` };
    expect(t.agentNotification(CHILD, "item/started", runs("inProgress"))).toMatchObject([
      { ...own, status: "running", payload: { toolUses: 1 } },
    ]);
    t.beginTurn({ ...ref, runId: "run_2" as never });
    expect(t.agentNotification(CHILD, "item/completed", runs("completed"))).toMatchObject([
      { runId: ref.runId, kind: "command", status: "done", parentNativeRef: own.nativeRef },
    ]);
    t.agentNotification(CHILD, "item/completed", says("alpha beta"));
    expect(
      t.agentNotification(CHILD, "turn/completed", { turn: { status: "completed" } }),
    ).toMatchObject([{ ...own, status: "done", payload: { result: "alpha beta" } }]);
    expect(t.backgroundWork).toBe(false);
    // Given more work now, it is the new turn's.
    expect(last(t.agentNotification(CHILD, "turn/started", {}))).toMatchObject({
      runId: "run_2",
      nativeRef: `agent:${CHILD}:2`,
    });
  });

  it("knows nothing of other threads", () => {
    expect(begin().agentNotification("other", "item/started", runs("inProgress"))).toEqual([]);
  });
});

describe("translator", () => {
  it("maps a turn: items, deltas, command output, usage and the end with its turn id", () => {
    const t = createCodexTranslator();
    t.beginTurn(ref);
    const out = [
      ...t.notification("turn/started", { threadId: "th", turn: { id: "tu1" } }),
      ...t.notification("item/started", {
        turnId: "tu1",
        item: { type: "agentMessage", id: "i1", text: "" },
      }),
      ...t.notification("item/agentMessage/delta", { turnId: "tu1", itemId: "i1", delta: "Hel" }),
      ...t.notification("item/started", {
        turnId: "tu1",
        item: {
          type: "commandExecution",
          id: "c1",
          command: "ls",
          status: "inProgress",
          aggregatedOutput: null,
        },
      }),
      ...t.notification("item/commandExecution/outputDelta", {
        turnId: "tu1",
        itemId: "c1",
        delta: "a.txt\n",
      }),
      ...t.notification("item/completed", {
        turnId: "tu1",
        item: {
          type: "commandExecution",
          id: "c1",
          command: "ls",
          status: "completed",
          aggregatedOutput: "a.txt\n",
          exitCode: 0,
        },
      }),
      ...t.notification("item/completed", {
        turnId: "tu1",
        item: { type: "agentMessage", id: "i1", text: "Hello" },
      }),
      ...t.notification("thread/tokenUsage/updated", {
        turnId: "tu1",
        tokenUsage: {
          total: { inputTokens: 900, outputTokens: 40 },
          last: { totalTokens: 940 },
          modelContextWindow: 200000,
        },
      }),
      // Another turn's traffic is not this run's.
      ...t.notification("item/started", {
        turnId: "other",
        item: { type: "agentMessage", id: "x" },
      }),
      ...t.notification("turn/completed", {
        turn: { id: "tu1", status: "completed", durationMs: 1200 },
      }),
    ];
    expect(
      out.map(
        (e) =>
          `${e.type}${"kind" in e && e.kind ? `:${e.kind}` : ""}${"status" in e ? `:${e.status}` : ""}`,
      ),
    ).toEqual([
      "turn-updated",
      "item-updated:assistant-text:running",
      "output-delta",
      "item-updated:command:running",
      "item-updated:running",
      "item-updated:done",
      "item-updated:done",
      "usage-updated",
      "item-updated:usage:done",
      "turn-updated",
    ]);
    expect(out.find((e) => e.type === "usage-updated")).toMatchObject({
      contextUsed: 940,
      contextWindow: 200000,
    });
    expect(out.at(-1)).toMatchObject({ phase: "ended", nativeTurnRef: "tu1" });
    const done = out.find(
      (e): e is Extract<typeof e, { type: "item-updated" }> =>
        e.type === "item-updated" && e.payload?.exitCode === 0,
    );
    expect(done?.payload).toMatchObject({ output: "a.txt\n" });
  });

  it("ends an interrupted turn as cancelled and a failed one with its classification", () => {
    const t = createCodexTranslator();
    t.beginTurn(ref);
    t.notification("turn/started", { turn: { id: "a" } });
    expect(
      t.notification("turn/completed", { turn: { id: "a", status: "interrupted" } }).at(-1),
    ).toMatchObject({
      phase: "failed",
      failure: { code: "cancelled" },
    });
    t.beginTurn(ref);
    // Usage windows become meters; the exhausted one sets the reset time (05 rule 17).
    expect(
      t.notification("account/rateLimits/updated", {
        rateLimits: {
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1_900_000_000 },
          secondary: { usedPercent: 42.4, windowDurationMins: 10_080, resetsAt: 1_900_500_000 },
        },
      }),
    ).toEqual([
      {
        type: "limits-updated",
        ...ref,
        limits: [
          {
            id: "primary",
            windowMinutes: 300,
            usedPercent: 100,
            exceeded: true,
            resetAt: 1_900_000_000_000,
          },
          {
            id: "secondary",
            windowMinutes: 10_080,
            usedPercent: 42,
            exceeded: false,
            resetAt: 1_900_500_000_000,
          },
        ],
      },
    ]);
    t.notification("turn/started", { turn: { id: "b" } });
    t.notification("error", {
      willRetry: false,
      error: { message: "limit", codexErrorInfo: "usageLimitExceeded" },
    });
    expect(
      t.notification("turn/completed", { turn: { id: "b", status: "failed" } }).at(-1),
    ).toMatchObject({
      failure: { code: "usage_limit", resetAt: 1_900_000_000_000 },
    });
  });

  it("classifies sign-in errors and caps output on code-point boundaries", () => {
    expect(classifyError({ message: "no", codexErrorInfo: "unauthorized" }, null).code).toBe(
      "auth_required",
    );
    expect(
      classifyError({ codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } }, null)
        .code,
    ).toBe("provider_error");
    const capped = capOutput("😀".repeat(30_000), 1000);
    expect(capped.includes("�")).toBe(false);
    expect(capped).toContain("omitted");
  });
});

describe("a subagent's approvals (decision 334)", () => {
  const CHILD = "child-1";

  /** A session in a turn, with its process's side of the wire and what the app hears. */
  async function working() {
    const replies: Record<string, unknown>[] = [];
    const events: AdapterEvent[] = [];
    let push: (message: unknown) => void = () => {};
    const results: Record<string, unknown> = {
      "config/read": { config: {} },
      "thread/start": { thread: { id: "t" } },
      "turn/start": { turn: { id: "tu1" } },
    };
    const session = await createCodexAdapter({
      executablePath: "codex",
      env: {},
      clientVersion: "0",
      logger: noopLogger,
      killTree: async () => {},
      spawn: () => {
        const f = fakeChild();
        push = (message) => f.push(`${JSON.stringify(message)}\n`);
        return {
          ...f.child,
          write: (text) => {
            const message = JSON.parse(text);
            if (message.method === undefined) replies.push(message);
            else if (message.id !== undefined) {
              const result = results[message.method] ?? {};
              queueMicrotask(() => push({ id: message.id, result }));
            }
            return true;
          },
          end: () => f.exit("ended"),
        };
      },
    }).openSession({ sessionId: "s", cwd: "/w", runtimeMode: "supervised" } as never);
    session.onEvent((event) => events.push(event));
    await session.startTurn({ ...ref, text: "hi" } as never);
    const note = (method: string, params: Record<string, unknown>) => push({ method, params });
    note("item/started", {
      threadId: "t",
      item: {
        type: "subAgentActivity",
        id: "a1",
        kind: "started",
        agentThreadId: CHILD,
        agentPath: "/root/touch_file",
      },
    });
    const asks = (id: number, method = "item/commandExecution/requestApproval", more = {}) =>
      push({ id, method, params: { threadId: CHILD, command: "touch a", ...more } });
    const heard = (type: string) => events.filter((e) => e.type === type);
    return { session, replies, note, asks, heard };
  }

  it("shows in the thread under the subagent's name, and the answer reaches it", async () => {
    const { session, replies, asks, heard } = await working();
    asks(0);
    expect(heard("ask-opened")).toMatchObject([
      {
        nativeRef: "0",
        kind: "approval",
        detail: { toolName: "Shell", command: "touch a", agent: "Touch file" },
      },
    ]);
    expect(replies).toEqual([]);
    await session.respond("0", { optionId: "accept" });
    expect(replies).toEqual([{ id: 0, result: { decision: "accept" } }]);
  });

  it("shows the diff of the file change it asks about", async () => {
    const { note, asks, heard } = await working();
    const changes = [{ path: "a.ts", kind: { type: "update" }, diff: "+x" }];
    note("item/started", {
      threadId: CHILD,
      item: { type: "fileChange", id: "f1", changes, status: "inProgress" },
    });
    asks(1, "item/fileChange/requestApproval", { itemId: "f1" });
    expect(heard("ask-opened")).toMatchObject([{ detail: { preview: "+x" } }]);
  });

  it("is withdrawn when Codex takes it back", async () => {
    const { note, asks, heard } = await working();
    asks(0);
    note("serverRequest/resolved", { threadId: CHILD, requestId: 0 });
    expect(heard("ask-resolved")).toMatchObject([{ nativeRef: "0", resolution: "withdrawn" }]);
  });

  it("is refused once the turn ended, so the subagent is not left waiting", async () => {
    const { replies, note, asks, heard } = await working();
    asks(0);
    note("turn/completed", { threadId: "t", turn: { id: "tu1", status: "interrupted" } });
    expect(replies).toMatchObject([{ id: 0, error: { code: -32603 } }]);
    asks(1);
    expect(replies).toMatchObject([{ id: 0 }, { id: 1, error: { code: -32603 } }]);
    expect(heard("ask-opened")).toHaveLength(1);
  });

  it("is refused from a thread that is no subagent of this one", async () => {
    const { replies, asks, heard } = await working();
    asks(0, undefined, { threadId: "stranger" });
    expect(replies).toMatchObject([{ id: 0, error: { code: -32603 } }]);
    expect(heard("ask-opened")).toEqual([]);
  });
});

describe("images Codex reports (decision 329)", () => {
  /** A translator whose host keeps every image but those named "gone", and says what it was given. */
  function setup() {
    const given: ReportedImage[] = [];
    const translator = createCodexTranslator((source) => {
      given.push(source);
      return "path" in source && source.path.includes("gone") ? null : `${given.length}.png`;
    });
    translator.beginTurn(ref);
    const send = (method: string, item: Record<string, unknown>) =>
      translator.notification(method, { item })[0] as {
        kind?: string;
        status: string;
        payload: Record<string, unknown>;
      };
    return { given, send };
  }

  it("keeps an image the agent looked at, once, when the item completes", () => {
    const { given, send } = setup();
    const item = { type: "imageView", id: "v1", path: "/tmp/a/view.png" };
    expect(send("item/started", item).payload).toEqual({
      name: "View image",
      summary: "/tmp/a/view.png",
    });
    expect(given).toEqual([]);
    expect(send("item/completed", item).payload).toEqual({
      name: "View image",
      summary: "/tmp/a/view.png",
      images: [{ image: "1.png", path: "/tmp/a/view.png" }],
    });
    expect(given).toEqual([{ path: "/tmp/a/view.png" }]);
  });

  it("says only the path of an image that could not be kept", () => {
    const { send } = setup();
    const done = send("item/completed", { type: "imageView", id: "v1", path: "/tmp/gone.png" });
    expect(done.payload).toEqual({ name: "View image", summary: "/tmp/gone.png" });
  });

  it("shows a generated image from its saved file, or from its bytes without one", () => {
    const { given, send } = setup();
    const item = { type: "imageGeneration", id: "g1", status: "in_progress", result: "" };
    expect(send("item/started", item)).toMatchObject({ kind: "tool-call", status: "running" });
    const saved = { ...item, status: "completed", result: "iVBORw0K", savedPath: "/home/g1.png" };
    expect(send("item/completed", saved)).toMatchObject({
      status: "done",
      payload: { name: "Generate image", images: [{ image: "1.png", path: "/home/g1.png" }] },
    });
    const bytes = { type: "imageGeneration", id: "g2", status: "completed", result: "iVBORw0K" };
    expect(send("item/completed", bytes).payload.images).toEqual([{ image: "2.png" }]);
    const lost = { ...bytes, id: "g3", savedPath: "/home/gone.png" };
    expect(send("item/completed", lost).payload.images).toEqual([{ image: "4.png" }]);
    expect(given).toEqual([
      { path: "/home/g1.png" },
      { base64: "iVBORw0K" },
      { path: "/home/gone.png" },
      { base64: "iVBORw0K" },
    ]);
  });

  it("says why an image was not generated", () => {
    const { given, send } = setup();
    const failed = send("item/completed", {
      type: "imageGeneration",
      id: "g1",
      status: "completed",
      result: "",
      failure: { type: "usageLimitExceeded", limitId: "images", resetsAt: null },
    });
    expect(failed.status).toBe("failed");
    expect(failed.payload.error).toMatch(/limit/);
    expect(given).toEqual([]);
  });

  it("keeps the images a tool returned, at most 12, and loads nothing from the web", () => {
    const { given, send } = setup();
    const mcp = send("item/completed", {
      type: "mcpToolCall",
      id: "m1",
      server: "unityMCP",
      tool: "manage_camera",
      status: "completed",
      result: {
        content: [
          { type: "text", text: "Done." },
          { type: "image", data: "iVBORw0K", mimeType: "image/png" },
        ],
      },
    });
    expect(mcp.payload).toEqual({
      name: "unityMCP: manage_camera",
      summary: "",
      images: [{ image: "1.png" }],
    });
    const dynamic = send("item/completed", {
      type: "dynamicToolCall",
      id: "d1",
      tool: "shot",
      status: "completed",
      contentItems: [
        { type: "inputImage", imageUrl: "https://example.com/a.png" },
        { type: "inputImage", imageUrl: "data:image/jpeg;base64,/9j/4AAQ" },
      ],
    });
    expect(dynamic.payload.images).toEqual([{ image: "2.png" }]);
    expect(given).toEqual([{ base64: "iVBORw0K" }, { base64: "/9j/4AAQ" }]);
    const many = send("item/completed", {
      type: "mcpToolCall",
      id: "m2",
      server: "s",
      tool: "t",
      status: "completed",
      result: { content: Array.from({ length: 20 }, () => ({ type: "image", data: "iVBORw0K" })) },
    });
    expect(many.payload.images).toHaveLength(12);
  });
});

describe("the speed a thread runs at (decision 331)", () => {
  const FAST = { id: "priority", name: "Fast", description: "2x speed, increased usage" };

  /** A Codex that answers each request at once; `config` is the user's own config.toml. */
  function scripted(
    config: { model?: string; service_tier?: string; model_reasoning_effort?: string },
    keptEffort: string | null = null,
  ) {
    const sent: { method: string; params: Record<string, unknown> }[] = [];
    const results: Record<string, (params: Record<string, unknown>) => unknown> = {
      "account/read": () => ({ account: null, requiresOpenaiAuth: false }),
      "config/read": () => ({ config }),
      "model/list": () => ({
        data: [
          {
            id: "astra",
            isDefault: true,
            serviceTiers: [FAST],
            defaultServiceTier: null,
            supportedReasoningEfforts: ["low", "medium", "high"].map((reasoningEffort) => ({
              reasoningEffort,
            })),
            defaultReasoningEffort: "medium",
          },
          { id: "plain", isDefault: false },
        ],
        nextCursor: null,
      }),
      "thread/start": (p) => ({
        thread: { id: "t" },
        serviceTier: p.serviceTier ?? (config.service_tier === "fast" ? "priority" : null),
      }),
      "thread/resume": () => ({ thread: { id: "t" }, reasoningEffort: keptEffort }),
      "turn/start": () => ({ turn: { id: "turn" } }),
    };
    const host: CodexHost = {
      executablePath: "codex",
      env: {},
      clientVersion: "0",
      logger: noopLogger,
      killTree: async () => {},
      spawn: () => {
        const f = fakeChild();
        return {
          ...f.child,
          write: (text) => {
            const { id, method, params } = JSON.parse(text);
            if (id === undefined) return true;
            sent.push({ method, params });
            const result = results[method]?.(params) ?? {};
            queueMicrotask(() => f.push(`${JSON.stringify({ id, result })}\n`));
            return true;
          },
          end: () => f.exit("ended"),
        };
      },
    };
    const tiers = (method: string) =>
      sent.filter((m) => m.method === method).map((m) => m.params.serviceTier);
    const efforts = () => sent.filter((m) => m.method === "turn/start").map((m) => m.params.effort);
    return { host, tiers, efforts };
  }

  const pick = (speed: string | null) => ({ model: "astra", effort: null, agentMode: null, speed });
  const open = (host: CodexHost, speed: string | null, resumeRef: string | null = null) =>
    createCodexAdapter(host).openSession({
      sessionId: "s" as never,
      cwd: "/w",
      runtimeMode: "supervised",
      resumeRef,
      modelSelection: pick(speed),
    } as never);

  it("lists each model's speeds and the one the user's config gives it", async () => {
    const fast = await probeCodex(scripted({ service_tier: "fast" }).host, "/w");
    expect(fast.models[0]).toMatchObject({
      speeds: [{ id: "priority", label: "Fast", description: "2x speed, increased usage" }],
      defaultSpeed: "priority",
    });
    expect(fast.models[1]).not.toHaveProperty("speeds");
    const unset = await probeCodex(scripted({}).host, "/w");
    expect(unset.models[0]?.defaultSpeed).toBe("standard");
  });

  it("marks the config's model as the default, the one that runs with none chosen", async () => {
    const { models } = await probeCodex(scripted({ model: "plain" }).host, "/w");
    expect(models.map((m) => m.isDefault)).toEqual([false, true]);
  });

  it("a new thread follows the config unless a speed is chosen, Standard included", async () => {
    const own = scripted({ service_tier: "fast" });
    await open(own.host, null);
    expect(own.tiers("thread/start")).toEqual([undefined]);
    const standard = scripted({ service_tier: "fast" });
    await open(standard.host, "standard");
    expect(standard.tiers("thread/start")).toEqual(["default"]);
  });

  it("a resumed thread takes the choice or the config, not the speed Codex kept for it", async () => {
    const resumed = async (config: { service_tier?: string }, speed: string | null) => {
      const codex = scripted(config);
      await open(codex.host, speed, "t");
      return codex.tiers("thread/resume");
    };
    expect(await resumed({ service_tier: "fast" }, null)).toEqual(["priority"]);
    expect(await resumed({ service_tier: "fast" }, "standard")).toEqual(["default"]);
    expect(await resumed({}, null)).toEqual(["default"]);
    expect(await resumed({}, "priority")).toEqual(["priority"]);
  });

  it("a change goes with the next turn, once, and clearing it returns to the config", async () => {
    const codex = scripted({ service_tier: "fast" });
    const session = await open(codex.host, null);
    const speeds = [null, "standard", "standard", null];
    for (const [i, speed] of speeds.entries()) {
      await session.startTurn({
        runId: ref.runId,
        attempt: i + 1,
        text: "hi",
        modelSelection: pick(speed),
      } as never);
    }
    expect(codex.tiers("turn/start")).toEqual([undefined, "default", undefined, "priority"]);
  });

  /** One turn for each effort; null is the default. */
  const turns = async (
    codex: ReturnType<typeof scripted>,
    efforts: (string | null)[],
    resumeRef: string | null = null,
  ) => {
    const session = await open(codex.host, null, resumeRef);
    for (const [i, effort] of efforts.entries()) {
      await session.startTurn({
        runId: ref.runId,
        attempt: i + 1,
        text: "hi",
        modelSelection: { model: null, effort, agentMode: null },
      } as never);
    }
    return codex.efforts();
  };

  it("the config's effort is the default where the model takes it (decision 350)", async () => {
    const effort = async (level?: string) =>
      (await probeCodex(scripted(level ? { model_reasoning_effort: level } : {}).host, "/w"))
        .models[0]?.defaultEffort;
    expect(await effort("high")).toBe("high");
    expect(await effort("unheard-of")).toBe("medium");
    expect(await effort()).toBe("medium");
  });

  it("an effort needs no model, and clearing it returns to the default (decision 350)", async () => {
    expect(await turns(scripted({}), [null, "low", null, null])).toEqual([
      undefined,
      "low",
      "medium",
      undefined,
    ]);
    const own = scripted({ model_reasoning_effort: "high" });
    expect(await turns(own, ["low", null])).toEqual(["low", "high"]);
  });

  it("a resumed thread does not stay on an effort Codex kept for it (decision 350)", async () => {
    expect(await turns(scripted({}, "low"), [null], "t")).toEqual(["medium"]);
    expect(await turns(scripted({}, "medium"), [null], "t")).toEqual([undefined]);
  });
});

describe("a message steered into a Codex turn (decision 336)", () => {
  const echo = (clientId: string | null, text: string) => ({
    item: { type: "userMessage", id: "u", clientId, content: [{ type: "text", text }] },
  });
  const inTurn = () => {
    const t = createCodexTranslator();
    t.beginTurn(ref);
    t.setCodexTurnId("tu1");
    return t;
  };

  it("is read once, when Codex shows it among the turn's items", () => {
    const t = inTurn();
    expect(t.notification("item/started", echo(null, "the first message"))).toEqual([]);
    t.expectSteer("msg_1", "wait");
    expect(t.notification("item/started", echo("msg_1", "wait"))).toMatchObject([
      { type: "steer-updated", messageId: "msg_1", state: "delivered" },
    ]);
    expect(t.notification("item/completed", echo("msg_1", "wait"))).toEqual([]);
  });

  it("is known by its text from a Codex that drops our id", () => {
    const t = inTurn();
    t.expectSteer("msg_1", "wait");
    expect(t.notification("item/started", echo(null, "wait"))).toMatchObject([
      { messageId: "msg_1" },
    ]);
  });

  it("a refused one is forgotten", () => {
    const t = inTurn();
    t.expectSteer("msg_1", "wait");
    t.forgetSteer("msg_1");
    expect(t.notification("item/started", echo("msg_1", "wait"))).toEqual([]);
  });
});

describe("a folder's CLAUDE.md for Codex (decision 346)", () => {
  /** The config sent as a session opens; `read` is Codex's answer about the user's own. */
  async function sentConfig(method: string, read: Record<string, unknown>) {
    let config: unknown;
    const results: Record<string, Record<string, unknown>> = {
      "config/read": read,
      "thread/start": { result: { thread: { id: "t" } } },
      "thread/resume": { result: { thread: { id: "t" } } },
    };
    await createCodexAdapter({
      executablePath: "codex",
      env: {},
      clientVersion: "0",
      logger: noopLogger,
      killTree: async () => {},
      spawn: () => {
        const f = fakeChild();
        return {
          ...f.child,
          write: (text) => {
            const message = JSON.parse(text);
            if (message.id === undefined) return true;
            if (message.method === method) config = message.params.config;
            const answer = results[message.method] ?? { result: {} };
            queueMicrotask(() => f.push(`${JSON.stringify({ id: message.id, ...answer })}\n`));
            return true;
          },
          end: () => f.exit("ended"),
        };
      },
    }).openSession({
      sessionId: "s",
      cwd: "/w",
      runtimeMode: "supervised",
      resumeRef: method === "thread/resume" ? "t" : null,
      toolServer: { name: "codeforge", url: "http://x", headers: {}, tools: ["a"] },
    } as never);
    return config;
  }
  const tools = {
    "mcp_servers.codeforge": { url: "http://x", http_headers: {}, enabled_tools: ["a"] },
  };

  it.each(["thread/start", "thread/resume"])("%s names it after the user's own", async (method) => {
    expect(await sentConfig(method, { result: { config: {} } })).toEqual({
      ...tools,
      project_doc_fallback_filenames: ["CLAUDE.md"],
    });
    const own = { project_doc_fallback_filenames: ["TEAM.md", "CLAUDE.md"] };
    expect(await sentConfig(method, { result: { config: own } })).toEqual({ ...tools, ...own });
  });

  it("leaves the user's setting alone when it could not be read", async () => {
    const failed = { error: { code: -1, message: "no" } };
    expect(await sentConfig("thread/start", failed)).toEqual(tools);
  });
});

describe("picking a conversation back up (decision 352)", () => {
  it("carries the file, then resumes by id with no field Codex calls experimental", async () => {
    const calls: string[] = [];
    let resume: Record<string, unknown> = {};
    const session = await createCodexAdapter({
      executablePath: "codex",
      env: {},
      clientVersion: "0",
      logger: noopLogger,
      killTree: async () => {},
      carryConversation: async (id) => {
        calls.push(`carry ${id}`);
        return "/home/sessions/rollout-t.jsonl";
      },
      spawn: () => {
        const f = fakeChild();
        return {
          ...f.child,
          write: (text) => {
            const { id, method, params } = JSON.parse(text);
            if (id === undefined) return true;
            let answer: Record<string, unknown> = { result: {} };
            if (method === "thread/resume") {
              calls.push(method);
              resume = params;
              // What Codex 0.177 answers a client without the experimental API.
              answer =
                "path" in params
                  ? {
                      error: {
                        code: -32600,
                        message: "thread/resume.path requires experimentalApi capability",
                      },
                    }
                  : { result: { thread: { id: "t" } } };
            }
            queueMicrotask(() => f.push(`${JSON.stringify({ id, ...answer })}\n`));
            return true;
          },
          end: () => f.exit("ended"),
        };
      },
    }).openSession({
      sessionId: "s",
      cwd: "/w",
      runtimeMode: "supervised",
      resumeRef: "t",
    } as never);
    expect(calls).toEqual(["carry t", "thread/resume"]);
    expect(resume).toMatchObject({ threadId: "t" });
    expect(resume).not.toHaveProperty("path");
    await session.close();
  });

  it("goes on in a fork when another program holds the conversation (decision 355)", async () => {
    const open = (forks: boolean) => {
      const calls: { method: string; params: Record<string, unknown> }[] = [];
      const session = createCodexAdapter({
        executablePath: "codex",
        env: {},
        clientVersion: "0",
        logger: noopLogger,
        killTree: async () => {},
        spawn: () => {
          const f = fakeChild();
          return {
            ...f.child,
            write: (text) => {
              const { id, method, params } = JSON.parse(text);
              if (id === undefined) return true;
              calls.push({ method, params });
              const refuse = (message: string) => ({ error: { code: -32600, message } });
              let answer: Record<string, unknown> = { result: {} };
              if (method === "thread/resume")
                answer = refuse("thread t already has an active writer");
              if (method === "thread/fork") {
                answer = forks ? { result: { thread: { id: "copy" } } } : refuse("no");
              }
              if (method === "turn/start") answer = { result: { turn: { id: "turn" } } };
              queueMicrotask(() => f.push(`${JSON.stringify({ id, ...answer })}\n`));
              return true;
            },
            end: () => f.exit("ended"),
          };
        },
      }).openSession({
        sessionId: "s",
        cwd: "/w",
        runtimeMode: "supervised",
        resumeRef: "t",
      } as never);
      return { session, calls, methods: () => calls.map((c) => c.method) };
    };

    const held = open(true);
    const session = await held.session;
    expect(session.resumeLost).toBe(false);
    expect(held.calls.find((c) => c.method === "thread/fork")?.params).toMatchObject({
      threadId: "t",
      cwd: "/w",
      excludeTurns: true,
    });
    const events: unknown[] = [];
    session.onEvent((event) => events.push(event));
    await session.startTurn({ runId: "r", attempt: 1, text: "go on", attachments: [] } as never);
    // The turn is the copy's, and the thread remembers the copy from here on.
    expect(held.calls.at(-1)).toMatchObject({ method: "turn/start", params: { threadId: "copy" } });
    expect(events).toContainEqual(
      expect.objectContaining({ type: "session-updated", nativeSessionId: "copy" }),
    );
    await session.close();

    // Never a fresh conversation: when it cannot be forked either, the run says why.
    const stuck = open(false);
    await expect(stuck.session).rejects.toMatchObject({ code: "conversation_in_use" });
    expect(stuck.methods()).not.toContain("thread/start");
    expect(held.methods()).not.toContain("thread/start");
  });
});
