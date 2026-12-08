import type { RuntimeMode } from "@codeforge/contracts";
import type { AdapterEvent } from "@codeforge/core";
import { noopLogger } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { type ClaudeHost, createClaudeAdapter } from "./adapter.ts";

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
