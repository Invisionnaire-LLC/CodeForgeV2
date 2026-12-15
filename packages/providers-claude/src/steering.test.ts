import type { AdapterEvent } from "@codeforge/core";
import { noopLogger } from "@codeforge/shared";
import { describe, expect, it } from "vitest";
import { type ClaudeHost, createClaudeAdapter } from "./adapter.ts";

type Query = NonNullable<ClaudeHost["query"]>;
interface Sent {
  uuid?: string;
  message: { content: unknown };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const turn = { runId: "run_1" as never, attempt: 1 };
const INIT = {
  type: "system",
  subtype: "init",
  session_id: "s",
  capabilities: ["msg_lifecycle_v1"],
};
const RESULT = { type: "result", subtype: "success", is_error: false, usage: {} };

/** A session in a turn, with the CLI's side of it: what it was sent and what it says. */
async function working(receipt?: { still_queued: string[] }) {
  const sent: Sent[] = [];
  const interrupts: unknown[] = [];
  const said: unknown[] = [];
  let wake = () => {};
  let ended = false;
  const query = ((args: { prompt: AsyncIterable<Sent> }) => {
    void (async () => {
      for await (const message of args.prompt) sent.push(message);
    })();
    return {
      interrupt: async (options: unknown) => {
        interrupts.push(options);
        return receipt;
      },
      async *[Symbol.asyncIterator]() {
        while (!ended || said.length > 0) {
          if (said.length > 0) yield said.shift();
          else
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
        }
      },
    };
  }) as unknown as Query;
  const session = await createClaudeAdapter({
    executablePath: "/bin/claude",
    env: {},
    spawn: () => {
      throw new Error("no process");
    },
    killTree: async () => {},
    logger: noopLogger,
    readAttachment: async () => "AAAA",
    query,
  }).openSession({
    sessionId: "ses_1" as never,
    threadId: "thr_1" as never,
    cwd: "/w",
    runtimeMode: "supervised",
  });
  const events: AdapterEvent[] = [];
  session.onEvent((e) => events.push(e));
  await session.startTurn({ ...turn, text: "go" });
  const say = async (...messages: unknown[]) => {
    said.push(...messages);
    wake();
    await tick();
  };
  const life = (state: string) =>
    say({ type: "command_lifecycle", command_uuid: sent.at(-1)?.uuid, state });
  const ends = () =>
    events.filter((e) => e.type === "turn-updated" && e.phase !== "started").length;
  const read = () => events.filter((e) => e.type === "steer-updated").map((e) => e.messageId);
  const steer = async () => {
    await session.steer(turn, { messageId: "msg_1", text: "wait" });
    await tick();
  };
  const exit = async () => {
    ended = true;
    await say();
  };
  return { session, sent, interrupts, say, life, ends, read, steer, exit };
}

describe("a message steered into a Claude turn (decision 336)", () => {
  it("is read when the CLI takes it up, not when it is sent", async () => {
    const c = await working();
    await c.say(INIT);
    await c.steer();
    expect(c.sent.at(-1)?.message.content).toBe("wait");
    await c.life("queued");
    expect(c.read()).toEqual([]);
    await c.life("started");
    expect(c.read()).toEqual(["msg_1"]);
    await c.say(RESULT);
    expect(c.ends()).toBe(1);
  });

  it("carries its images", async () => {
    const c = await working();
    await c.say(INIT);
    await c.session.steer(turn, {
      messageId: "msg_1",
      text: "like this",
      attachments: [{ name: "a.png", mime: "image/png", kind: "image", path: "/d/a.png" }],
    });
    await tick();
    expect(c.sent.at(-1)?.message.content).toMatchObject([
      { type: "text", text: "like this" },
      { type: "image", source: { media_type: "image/png", data: "AAAA" } },
    ]);
  });

  it("sent before the CLI is up waits for it", async () => {
    const c = await working();
    await c.steer();
    expect(c.sent).toHaveLength(1);
    await c.say(INIT);
    expect(c.sent).toHaveLength(2);
  });

  it("too late for the turn, it goes on in the same run", async () => {
    const c = await working();
    await c.say(INIT);
    await c.steer();
    await c.say(RESULT);
    expect(c.ends()).toBe(0);
    await c.life("started");
    expect(c.read()).toEqual(["msg_1"]);
    await c.say(RESULT);
    expect(c.ends()).toBe(1);
  });

  it("the held end is reported if the CLI drops the message or exits", async () => {
    const dropped = await working();
    await dropped.say(INIT);
    await dropped.steer();
    await dropped.say(RESULT);
    await dropped.life("cancelled");
    expect(dropped.ends()).toBe(1);
    const gone = await working();
    await gone.say(INIT);
    await gone.steer();
    await gone.say(RESULT);
    await gone.exit();
    expect(gone.ends()).toBe(1);
  });

  it("Stop withdraws what is unread", async () => {
    const c = await working({ still_queued: [] });
    await c.say(INIT);
    await c.steer();
    await c.session.interrupt(turn);
    expect(c.interrupts).toEqual([{ cancelQueued: true }]);
    await c.life("cancelled");
    await c.say({ ...RESULT, subtype: "error_during_execution", is_error: true });
    expect(c.ends()).toBe(1);
    expect(c.read()).toEqual([]);
  });

  it("is refused by a CLI that does not confirm, and once the turn has ended", async () => {
    const old = await working();
    await old.say({ ...INIT, capabilities: [] });
    await expect(old.steer()).rejects.toThrow("does not confirm");
    const c = await working();
    await c.say(INIT, RESULT);
    await expect(c.steer()).rejects.toThrow("has ended");
    expect(c.sent).toHaveLength(1);
  });
});
