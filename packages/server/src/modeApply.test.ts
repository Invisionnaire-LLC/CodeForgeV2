import type { InstanceView, RunId, RuntimeMode } from "@codeforge/contracts";
import { createReplayAdapter, type ProviderAdapter, REPLAY_INSTANCE_ID } from "@codeforge/core";
import type { ManualScheduler } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

interface Applied {
  runtimeMode: RuntimeMode;
  agentMode: string | null;
}

/**
 * The replay account offering every mode, with sessions that take a mode while a turn runs.
 * `order` notes what reached the session, in the order it did.
 */
function takingModes(applied: Applied[], order: string[] = []) {
  return (scheduler: ManualScheduler): ProviderAdapter => {
    const replay = createReplayAdapter({
      scheduler,
      clock: scheduler.clock,
      startDelayMs: 100,
      chunkDelayMs: 20,
      capabilities: { runtimeModes: ["supervised", "auto-edit", "full-access"] },
    });
    return {
      ...replay,
      async openSession(options) {
        const session = await replay.openSession(options);
        const respond = session.respond.bind(session);
        return Object.assign(session, {
          applyMode: async (mode: Applied) => {
            applied.push(mode);
            order.push("mode");
          },
          respond: async (...args: Parameters<typeof respond>) => {
            order.push("answer");
            await respond(...args);
          },
        });
      },
    };
  };
}

const agentModes: NonNullable<InstanceView["catalog"]> = {
  source: "bundled",
  updatedAt: 1,
  models: [],
  agentModes: [
    { id: "default", label: "Manual", description: "" },
    { id: "bypass", label: "Bypass permissions", description: "" },
  ],
  defaultAgentMode: "default",
};

describe("a mode chosen while a run is going (decision 221)", () => {
  it("reaches the live session at once, and the next turn still starts in it", async () => {
    const applied: Applied[] = [];
    const h = await createHarness({ adapter: takingModes(applied) });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await h.advance(300);
    expect(h.store.read.activeRun(threadId)).not.toBeNull();

    expect(
      h.client({ type: "thread.setRuntimeMode", payload: { threadId, runtimeMode: "full-access" } })
        .status,
    ).toBe("accepted");
    await h.advance(40);
    expect(applied).toEqual([{ runtimeMode: "full-access", agentMode: null }]);

    await h.settle();
    // Full access is still what the next turn's process starts in (decision 87).
    h.send(threadId, "hello");
    await h.settle();
    expect(h.sessions.openMode(REPLAY_INSTANCE_ID, threadId)).toBe("full-access");
    expect(applied).toHaveLength(1);
  });

  it("waits for the next turn when nothing is running", async () => {
    const applied: Applied[] = [];
    const h = await createHarness({ adapter: takingModes(applied) });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hello");
    await h.settle();

    h.client({ type: "thread.setRuntimeMode", payload: { threadId, runtimeMode: "auto-edit" } });
    await h.settle();
    expect(applied).toEqual([]);
  });

  it("hands on an agent's own mode too, and only when it changed", async () => {
    const applied: Applied[] = [];
    const h = await createHarness({ adapter: takingModes(applied), catalog: agentModes });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/slow");
    await h.advance(300);

    const set = (agentMode: string | null) =>
      h.client({
        type: "thread.setModel",
        payload: { threadId, modelSelection: { model: null, effort: null, agentMode } },
      });
    expect(set("bypass").status).toBe("accepted");
    await h.advance(40);
    expect(applied).toEqual([{ runtimeMode: "supervised", agentMode: "bypass" }]);
    // The same mode again is no change.
    set("bypass");
    await h.advance(40);
    expect(applied).toHaveLength(1);
    await h.settle();
  });
});

describe("entering full access with an approval on screen (decision 222)", () => {
  async function waitingOnAsk() {
    const applied: Applied[] = [];
    const order: string[] = [];
    const h = await createHarness({ adapter: takingModes(applied, order) });
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    const [ask] = h.store.read.openAsks(run?.id as RunId);
    if (!ask || run?.status !== "waiting") throw new Error("no open ask");
    const setMode = (runtimeMode: RuntimeMode) =>
      h.client({ type: "thread.setRuntimeMode", payload: { threadId, runtimeMode } });
    return { h, threadId, ask, order, setMode };
  }

  it("approves it with the agent's one-time approval, after the session has the mode", async () => {
    const { h, threadId, ask, order, setMode } = await waitingOnAsk();
    expect(setMode("full-access").status).toBe("accepted");
    await h.settle();
    expect(h.store.read.ask(ask.id)).toMatchObject({
      status: "answered",
      answer: { optionId: "allow" },
    });
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    // The mode first: the agent's next action must not ask again.
    expect(order).toEqual(["mode", "answer"]);
  });

  it("a mode below full access leaves it for the user", async () => {
    const { h, threadId, ask, setMode } = await waitingOnAsk();
    setMode("auto-edit");
    await h.settle();
    expect(h.store.read.ask(ask.id)?.status).toBe("open");
    expect(h.store.read.lastRun(threadId)?.status).toBe("waiting");
  });

  it("a question is not an approval: it stays", async () => {
    const { h, threadId, ask, setMode } = await waitingOnAsk();
    h.sqlite.prepare("UPDATE asks SET kind = 'question' WHERE id = ?").run(ask.id);
    setMode("full-access");
    await h.settle();
    expect(h.store.read.ask(ask.id)?.status).toBe("open");
    expect(h.store.read.lastRun(threadId)?.status).toBe("waiting");
  });

  it("an ask whose agent offers no one-time approval stays", async () => {
    const { h, ask, setMode } = await waitingOnAsk();
    const options = [
      { id: "decline", label: "Decline", tone: "deny" },
      { id: "cancel", label: "Cancel", tone: "neutral" },
    ];
    h.sqlite
      .prepare("UPDATE asks SET options = ? WHERE id = ?")
      .run(JSON.stringify(options), ask.id);
    setMode("full-access");
    await h.settle();
    expect(h.store.read.ask(ask.id)?.status).toBe("open");
  });
});
