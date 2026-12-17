import type { RunId, ThreadId } from "@codeforge/contracts";
import { createReplayAdapter, type EngineDb, REPLAY_INSTANCE_ID, type Tx } from "@codeforge/core";
import { describe, expect, it } from "vitest";
import { createHarness } from "./testing/harness.ts";

function itemTexts(h: Awaited<ReturnType<typeof createHarness>>, threadId: ThreadId) {
  return h.sqlite
    .prepare("SELECT payload, status FROM items WHERE thread_id = ? ORDER BY sequence")
    .all(threadId)
    .map((r) => ({ text: JSON.parse(String(r.payload)).text as string, status: String(r.status) }));
}

describe("commit and receipts", () => {
  it("delivers events in sequence order even when a listener commits while they publish", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    let nested = false;
    h.engine.onEvents((events) => {
      // A listener reacting to an event with a new command (as the server does for accounts).
      if (!nested && events.some((e) => e.type === "thread.created")) {
        nested = true;
        const created = events.find((e) => e.type === "thread.created");
        h.client({
          type: "thread.rename",
          payload: { threadId: created?.threadId as never, title: "Renamed at once" },
        });
      }
    });
    const seen: number[] = [];
    h.engine.onEvents((events) => seen.push(...events.map((e) => e.sequence)));
    await h.thread(projectId);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect([...seen].sort((a, b) => a - b)).toEqual(seen);
  });

  it("a duplicate command id has no second effect and returns the stored result", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const commandId = h.ids.next("command");
    const first = h.client({ type: "thread.create", payload: { projectId } }, commandId);
    const eventsAfterFirst = h.count("events");
    const again = h.client({ type: "thread.create", payload: { projectId } }, commandId);
    expect(again).toEqual(first);
    expect(h.count("threads")).toBe(1);
    expect(h.count("events")).toBe(eventsAfterFirst);
  });

  it("stores rejections too, and a rejection produces no events", async () => {
    const h = await createHarness();
    await h.project("/a");
    const before = h.count("events");
    const commandId = h.ids.next("command");
    const rejected = h.client({ type: "project.create", payload: { rootPath: "/A" } }, commandId);
    expect(rejected).toMatchObject({ status: "rejected", error: { code: "project_exists" } });
    expect(h.client({ type: "project.create", payload: { rootPath: "/A" } }, commandId)).toEqual(
      rejected,
    );
    expect(h.count("events")).toBe(before);
  });

  it("rejects missing and non-directory paths with their codes", async () => {
    const h = await createHarness();
    const check = (pathCheck: "missing" | "not-directory") =>
      h.submit({
        type: "project.create",
        payload: { rootPath: "/x", rootKey: "/x", name: "x", pathCheck },
      });
    expect(check("missing")).toMatchObject({ error: { code: "path_not_found" } });
    expect(check("not-directory")).toMatchObject({ error: { code: "path_not_directory" } });
  });

  it("rolls back everything when a reducer fails mid-commit", async () => {
    let failRunInsert = false;
    const h = await createHarness({
      wrapDb: (db: EngineDb): EngineDb => ({
        read: db.read,
        transaction: (fn) =>
          db.transaction((tx) =>
            fn({
              ...tx,
              insertRun: (run) => {
                if (failRunInsert) throw new Error("disk full");
                tx.insertRun(run);
              },
            } satisfies Tx),
          ),
      }),
    });
    const threadId = await h.thread(await h.project());
    const counts = () => ["events", "runs", "messages", "jobs", "receipts"].map(h.count);
    const before = counts();
    const published = h.events.length;
    failRunInsert = true;
    const result = h.send(threadId, "hello");
    expect(result).toMatchObject({ status: "rejected", error: { code: "internal" } });
    expect(counts()).toEqual(before);
    expect(h.events.length).toBe(published);
  });

  it("assigns gap-free sequences and publishes only committed events", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hi");
    await h.settle();
    const sequences = h.events.map((e) => e.sequence);
    expect(sequences).toEqual(sequences.map((_, i) => i + 1));
    expect(h.count("events")).toBe(sequences.length);
  });
});

describe("runs with the replay provider", () => {
  it("goes queued → starting → running → completed and streams the reply", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hello");
    await h.settle();

    const runTypes = h.events.filter((e) => e.type.startsWith("run.")).map((e) => e.type);
    expect(runTypes).toEqual(["run.queued", "run.attemptStarted", "run.started", "run.completed"]);
    const statuses = h.events
      .filter((e) => e.type === "thread.statusChanged")
      .map((e) => (e.payload as { status: string }).status);
    expect(statuses).toEqual(["running", "idle"]);

    const [item] = itemTexts(h, threadId);
    expect(item?.status).toBe("done");
    expect(item?.text).toContain("> hello");
    // Live deltas rebuild exactly the persisted text.
    expect(h.live.map((d) => d.text).join("")).toBe(item?.text);
  });

  it("streams two threads concurrently without mixing their output", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const a = await h.thread(projectId);
    const b = await h.thread(projectId);
    h.send(a, "first thread");
    h.send(b, "second thread");
    await h.settle();

    for (const [threadId, words] of [
      [a, "first thread"],
      [b, "second thread"],
    ] as const) {
      const [item] = itemTexts(h, threadId);
      expect(item?.text).toContain(`> ${words}`);
      const live = h.live.filter((d) => d.threadId === threadId);
      expect(live.map((d) => d.text).join("")).toBe(item?.text);
      expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    }
    // Their deltas really interleaved in time.
    const order = h.live.map((d) => d.threadId);
    expect(order.indexOf(b)).toBeLessThan(order.lastIndexOf(a));
  });

  it("queues a second message and starts it after the first run settles", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "one");
    h.send(threadId, "two");
    const queued = h.sqlite
      .prepare("SELECT ordinal, status FROM runs WHERE thread_id = ? ORDER BY ordinal")
      .all(threadId);
    // The baseline checkpoint goes first in the thread's lane, then the earliest run's turn (asked
    // for by both sends while the first had not begun; the second job finds nothing to do).
    expect(queued.map((r) => r.status)).toEqual(["queued", "queued"]);
    expect(
      h.sqlite
        .prepare("SELECT type FROM jobs WHERE thread_id IS NOT NULL ORDER BY created_at, rowid")
        .all()
        .map((r) => r.type),
    ).toEqual(["checkpoint-capture", "turn-start", "turn-start"]);

    await h.settle();
    const runs = h.sqlite
      .prepare(
        "SELECT ordinal, status, started_at, ended_at FROM runs WHERE thread_id = ? ORDER BY ordinal",
      )
      .all(threadId);
    expect(runs.map((r) => r.status)).toEqual(["completed", "completed"]);
    expect(Number(runs[1]?.started_at)).toBeGreaterThanOrEqual(Number(runs[0]?.ended_at));
    expect(itemTexts(h, threadId).map((i) => i.text.split("\n")[2])).toEqual(["> one", "> two"]);
  });

  it("settles a failed turn: open items fail, the run fails, the thread shows error", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/fail please");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    expect(run?.status).toBe("failed");
    expect(run?.failure?.code).toBe("provider_error");
    expect(itemTexts(h, threadId)[0]?.status).toBe("failed");
    expect(h.store.read.thread(threadId)?.status).toBe("error");
  });

  it("fails with workspace_missing when the project folder is gone, and works again once fixed", async () => {
    let moved = false;
    const h = await createHarness({
      workspaceExists: async (dir) => moved && dir.toLowerCase().includes("/moved/app"),
    });
    const projectId = await h.project("/work/app");
    const threadId = await h.thread(projectId);
    h.send(threadId, "hello");
    await h.settle();
    const failed = h.store.read.lastRun(threadId);
    expect(failed?.failure?.code).toBe("workspace_missing");

    // S03 "fix path": point the project at where the folder went, then retry.
    moved = true;
    expect(
      h.client({ type: "project.relocate", payload: { projectId, rootPath: "/moved/app" } }).status,
    ).toBe("accepted");
    expect(h.engine.read.project(projectId)?.rootPath).toBe("/moved/app");
    // Providers key conversations by folder: the next turn starts afresh with a summary.
    expect(h.engine.read.thread(threadId)?.handoffPending).toBe(true);
    h.client({ type: "run.retry", payload: { runId: failed?.id as RunId } });
    await h.settle();
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    // Another project's folder is refused.
    const other = await h.project("/work/other");
    expect(
      h.client({ type: "project.relocate", payload: { projectId: other, rootPath: "/moved/app" } }),
    ).toMatchObject({ status: "rejected", error: { code: "project_exists" } });
  });

  it("drops reports for a superseded attempt", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hello");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    const before = h.count("events");
    const result = h.submit({
      type: "adapter.report",
      payload: {
        runId: run?.id as RunId,
        attempt: 99,
        events: [{ type: "turn-updated", phase: "started", runId: run?.id as RunId, attempt: 99 }],
      },
    });
    expect(result.status).toBe("accepted");
    expect(h.count("events")).toBe(before);
  });

  it("removing a project archives its threads", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const threadId = await h.thread(projectId);
    h.client({ type: "project.remove", payload: { projectId } });
    expect(h.store.read.thread(threadId)?.archivedAt).not.toBeNull();
    expect(h.store.shellSnapshot().projects).toEqual([]);
    expect(h.store.shellSnapshot().threads).toEqual([]);
  });

  it("clears a thread: it leaves the list, its history stays, and a busy one is refused", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const threadId = await h.thread(projectId);
    h.send(threadId, "hello");
    expect(h.client({ type: "thread.archive", payload: { threadId } })).toMatchObject({
      status: "rejected",
      error: { code: "thread_busy" },
    });
    await h.settle();
    expect(h.client({ type: "thread.archive", payload: { threadId } }).status).toBe("accepted");
    expect(h.store.read.thread(threadId)?.archivedAt).not.toBeNull();
    expect(h.store.shellSnapshot().threads).toEqual([]);
    expect(h.count("messages")).toBeGreaterThan(0);
    // Again: accepted, nothing added.
    const before = h.count("events");
    h.client({ type: "thread.archive", payload: { threadId } });
    expect(h.count("events")).toBe(before);
  });
});

describe("asks", () => {
  async function waitingOnAsk() {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    const [ask] = h.store.read.openAsks(run?.id as RunId);
    if (!ask || !run) throw new Error("no open ask");
    return { h, threadId, run, ask };
  }

  it("blocks the run and shows needs-input until answered, then continues", async () => {
    const { h, threadId, run, ask } = await waitingOnAsk();
    expect(run.status).toBe("waiting");
    expect(h.store.read.thread(threadId)?.status).toBe("needs-input");
    expect(ask.detail.command).toBe("git status --short");
    expect(ask.options.map((o) => o.id)).toEqual(["allow", "allow-session", "deny"]);

    const result = h.client({
      type: "ask.respond",
      payload: { askId: ask.id, answer: { optionId: "allow" } },
    });
    expect(result.status).toBe("accepted");
    await h.settle();
    expect(h.store.read.ask(ask.id)?.status).toBe("answered");
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
    const command = h.sqlite
      .prepare("SELECT status, payload FROM items WHERE kind = 'command'")
      .get();
    expect(command?.status).toBe("done");
    expect(JSON.parse(String(command?.payload)).output).toContain("README.md");
  });

  it("can always be declined, with feedback, and the agent continues", async () => {
    const { h, threadId, ask } = await waitingOnAsk();
    h.client({
      type: "ask.respond",
      payload: { askId: ask.id, answer: { decline: { feedback: "not now" } } },
    });
    await h.settle();
    expect(h.store.read.ask(ask.id)).toMatchObject({
      status: "declined",
      answer: { decline: { feedback: "not now" } },
    });
    expect(h.store.read.lastRun(threadId)?.status).toBe("completed");
  });

  it("records the first answer only; the same answer again is accepted with no effect", async () => {
    const { h, ask } = await waitingOnAsk();
    const answer = (optionId: string) =>
      h.client({ type: "ask.respond", payload: { askId: ask.id, answer: { optionId } } });
    expect(answer("allow").status).toBe("accepted");
    const events = h.count("events");
    expect(answer("allow").status).toBe("accepted");
    expect(h.count("events")).toBe(events);
    expect(answer("deny")).toMatchObject({ status: "rejected", error: { code: "ask_not_open" } });
  });

  it("rejects an option the provider did not offer", async () => {
    const { h, ask } = await waitingOnAsk();
    const result = h.client({
      type: "ask.respond",
      payload: { askId: ask.id, answer: { optionId: "made-up" } },
    });
    expect(result).toMatchObject({ status: "rejected", error: { code: "validation_failed" } });
  });
});

describe("stop", () => {
  const interrupt = (
    h: Awaited<ReturnType<typeof createHarness>>,
    threadId: ThreadId,
    runId: RunId,
  ) => h.client({ type: "run.interrupt", payload: { threadId, runId, force: false } });

  async function streaming() {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hello");
    for (let i = 0; i < 6; i += 1) {
      await h.runner.drain();
      await new Promise((resolve) => setImmediate(resolve));
      h.scheduler.advance(60);
    }
    const run = h.store.read.lastRun(threadId);
    if (run?.status !== "running") throw new Error(`run is ${run?.status}`);
    return { h, threadId, runId: run.id };
  }

  it("ends a streaming run interrupted and leaves nothing running", async () => {
    const { h, threadId, runId } = await streaming();
    expect(interrupt(h, threadId, runId).status).toBe("accepted");
    await h.settle();
    const run = h.store.read.run(runId);
    expect(run?.status).toBe("interrupted");
    expect(run?.stopRequestedAt).not.toBeNull();
    expect(itemTexts(h, threadId).map((i) => i.status)).toEqual(["stopped"]);
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
  });

  it("dismisses an open ask when the run is stopped", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    const [ask] = h.store.read.openAsks(run?.id as RunId);
    interrupt(h, threadId, run?.id as RunId);
    await h.settle();
    expect(h.store.read.ask(ask?.id as never)?.status).toBe("dismissed");
    expect(h.store.read.run(run?.id as RunId)?.status).toBe("interrupted");
    expect(h.store.read.thread(threadId)?.status).toBe("idle");
  });

  it("ends a queued run at once without touching the running one", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "first");
    const second = h.send(threadId, "second");
    const secondId = (second.status === "accepted" ? second.createdIds[0] : "") as RunId;
    interrupt(h, threadId, secondId);
    expect(h.store.read.run(secondId)?.status).toBe("interrupted");
    await h.settle();
    expect(h.store.read.lastRun(threadId)?.id).toBe(secondId);
    const statuses = h.sqlite
      .prepare("SELECT status FROM runs WHERE thread_id = ? ORDER BY ordinal")
      .all(threadId)
      .map((r) => r.status);
    expect(statuses).toEqual(["completed", "interrupted"]);
  });

  it("stopping a finished run is accepted and changes nothing", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "hi");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    const before = h.count("events");
    expect(interrupt(h, threadId, run?.id as RunId).status).toBe("accepted");
    expect(h.count("events")).toBe(before);
  });
});

describe("lost conversations (05 rule 15)", () => {
  it("goes on in a new conversation with a summary and a notice when the old one is gone", async () => {
    // A replay provider made afresh on every boot forgets its conversations, as a CLI whose
    // transcript was deleted does.
    const h = await createHarness({
      adapter: (scheduler) =>
        createReplayAdapter({ scheduler, startDelayMs: 100, chunkDelayMs: 20 }),
    });
    const projectId = await h.project();
    const threadId = await h.thread(projectId);
    h.send(threadId, "remember the blue door");
    await h.settle();
    const before = h.engine.read.nativeSession(threadId, REPLAY_INSTANCE_ID);
    expect(before).not.toBeNull();

    await h.crashAndRestart();
    h.send(threadId, "what did I say?");
    await h.settle();
    const texts = itemTexts(h, threadId).map((i) => i.text);
    const reply = texts.at(-1) ?? "";
    expect(reply).toContain("could not be reopened");
    expect(reply).toContain("User: remember the blue door");
    expect(reply).toContain("what did I say?");
    const notices = h.sqlite
      .prepare("SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice'")
      .all(threadId)
      .map((r) => JSON.parse(String(r.payload)).code);
    expect(notices).toContain("conversation_lost");
    // The new conversation is the one kept from now on: the next send resumes it plainly.
    const after = h.engine.read.nativeSession(threadId, REPLAY_INSTANCE_ID);
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    h.send(threadId, "/recall");
    await h.settle();
    expect(itemTexts(h, threadId).at(-1)?.text).toContain("Earlier in this conversation you said:");
    expect(notices.filter((c) => c === "conversation_lost")).toHaveLength(1);
  });
});

describe("subagents (05 rule 14)", () => {
  it("stores a subagent's steps under its item, and they settle with the run", async () => {
    const h = await createHarness();
    const projectId = await h.project();
    const threadId = await h.thread(projectId);
    h.send(threadId, "/agent");
    await h.settle();
    const rows = h.sqlite
      .prepare(
        "SELECT id, kind, status, parent_item_id FROM items WHERE thread_id = ? ORDER BY sequence",
      )
      .all(threadId)
      .map((r) => ({
        id: String(r.id),
        kind: String(r.kind),
        status: String(r.status),
        parent: r.parent_item_id,
      }));
    const agent = rows.find((r) => r.kind === "subagent");
    expect(agent?.status).toBe("done");
    expect(rows.filter((r) => r.parent === agent?.id).map((r) => r.kind)).toEqual([
      "assistant-text",
      "tool-call",
    ]);
    // The main agent's own reply is not nested.
    expect(rows.filter((r) => r.kind === "assistant-text" && r.parent === null)).toHaveLength(1);
  });
});

describe("startup steps", () => {
  it("keeps the step a provider reports before its first output, once per change", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "/ask");
    await h.settle();
    const run = h.store.read.lastRun(threadId);
    if (!run) throw new Error("no run");
    const report = (startup: "connecting" | null) =>
      h.submit({
        type: "adapter.report",
        payload: {
          runId: run.id,
          attempt: run.attempt,
          events: [{ type: "startup-updated", startup, runId: run.id, attempt: run.attempt }],
        },
      });
    expect(run.startup).toBeNull();

    report("connecting");
    expect(h.store.read.run(run.id)?.startup).toBe("connecting");
    const before = h.count("events");
    report("connecting");
    expect(h.count("events")).toBe(before);

    report(null);
    expect(h.store.read.run(run.id)?.startup).toBeNull();
    expect(
      h.events
        .filter((e) => e.type === "run.startupChanged")
        .map((e) => (e.payload as { startup: string | null }).startup),
    ).toEqual(["connecting", null]);
  });
});

describe("idle sessions (04, session manager)", () => {
  it("closes a provider session left idle, never a busy one, and resumes on the next turn", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.send(threadId, "remember the blue door");
    await h.settle();
    const busy = new Set<string>();
    expect(await h.sessions.closeIdle(30 * 60_000, (id) => busy.has(id))).toBe(0);
    await h.advance(31 * 60_000, 60_000);
    busy.add(threadId);
    expect(await h.sessions.closeIdle(30 * 60_000, (id) => busy.has(id))).toBe(0);
    busy.clear();
    // Nor one whose subagents work on after their turn (decision 357).
    const session = h.sessions.get(REPLAY_INSTANCE_ID, threadId);
    if (!session) throw new Error("no session");
    session.backgroundWork = () => true;
    expect(await h.sessions.closeIdle(30 * 60_000, () => false)).toBe(0);
    session.backgroundWork = () => false;
    expect(await h.sessions.closeIdle(30 * 60_000, (id) => busy.has(id))).toBe(1);
    expect(h.sessions.get(REPLAY_INSTANCE_ID, threadId)).toBeNull();
    // The stored conversation resumes: the agent still remembers.
    h.send(threadId, "/recall");
    await h.settle();
    expect(itemTexts(h, threadId).at(-1)?.text).toContain("remember the blue door");
  });
});

describe("unread and pinned threads (03)", () => {
  it("is unread after a run settles or an ask opens, until a client shows it", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    const unread = () => {
      const t = h.engine.read.thread(threadId);
      return t?.attentionAt != null && (t.lastReadAt ?? 0) < t.attentionAt;
    };
    expect(unread()).toBe(false);
    h.send(threadId, "/slow");
    await h.advance(300);
    // Streaming output alone does not make a thread unread.
    expect(h.engine.read.thread(threadId)?.status).toBe("running");
    expect(unread()).toBe(false);
    await h.settle();
    expect(unread()).toBe(true);
    const before = h.count("events");
    expect(h.client({ type: "thread.markRead", payload: { threadId } }).status).toBe("accepted");
    expect(unread()).toBe(false);
    // Idempotent: a second read adds nothing.
    h.client({ type: "thread.markRead", payload: { threadId } });
    expect(h.count("events")).toBe(before + 1);
    h.send(threadId, "/ask");
    await h.settle();
    expect(h.engine.read.thread(threadId)?.status).toBe("needs-input");
    expect(unread()).toBe(true);
  });

  it("pins and unpins", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    h.client({ type: "thread.setPinned", payload: { threadId, pinned: true } });
    expect(h.engine.read.thread(threadId)?.pinned).toBe(true);
    h.client({ type: "thread.setPinned", payload: { threadId, pinned: false } });
    expect(h.engine.read.thread(threadId)?.pinned).toBe(false);
  });

  it("settles a thread, and the user's next message brings it back", async () => {
    const h = await createHarness();
    const threadId = await h.thread(await h.project());
    expect(h.engine.read.thread(threadId)?.settledAt).toBeNull();
    const settled = h.client({ type: "thread.setSettled", payload: { threadId, settled: true } });
    expect(settled.status).toBe("accepted");
    expect(h.engine.read.thread(threadId)?.settledAt).toEqual(expect.any(Number));
    // Idempotent: settling a settled thread adds nothing.
    const before = h.count("events");
    h.client({ type: "thread.setSettled", payload: { threadId, settled: true } });
    expect(h.count("events")).toBe(before);
    h.client({ type: "thread.setSettled", payload: { threadId, settled: false } });
    expect(h.engine.read.thread(threadId)?.settledAt).toBeNull();
    h.client({ type: "thread.setSettled", payload: { threadId, settled: true } });
    h.send(threadId, "one more thing");
    expect(h.engine.read.thread(threadId)?.settledAt).toBeNull();
    await h.settle();
  });
});
