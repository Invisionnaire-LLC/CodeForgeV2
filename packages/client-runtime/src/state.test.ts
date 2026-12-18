import type {
  CommandId,
  EventEnvelope,
  ItemId,
  ItemView,
  RunId,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import {
  applyLiveText,
  applyShellEvents,
  applyThreadEvents,
  emptyShell,
  emptyThread,
  itemText,
  shellFromSnapshot,
  type ThreadState,
} from "./state.ts";

const u = (n: number) => `0190b3a5-7c1e-7abc-8def-${String(n).padStart(12, "0")}`;
const threadId = `thr_${u(1)}` as ThreadId;
const runId = `run_${u(2)}` as RunId;
const itemId = `itm_${u(3)}` as ItemId;

const thread: ThreadView = {
  id: threadId,
  projectId: `prj_${u(4)}` as ThreadView["projectId"],
  title: "T",
  instanceId: `ins_${u(5)}` as ThreadView["instanceId"],
  runtimeMode: "supervised",
  interactionMode: "normal",
  status: "idle",
  archivedAt: null,
  pinned: false,
  settledAt: null,
  queuePaused: false,
  worktree: null,
  modelSelection: { model: null, effort: null, agentMode: null },
  context: null,
  handoffPending: false,
  previewUrl: null,
  titleSource: "default",
  attentionAt: null,
  lastReadAt: null,
  parentThreadId: null,
  lastActivityAt: 0,
  createdAt: 0,
  updatedAt: 0,
};

const item: ItemView = {
  id: itemId,
  threadId,
  runId,
  sequence: 1,
  kind: "assistant-text",
  status: "running",
  startedAt: 0,
  endedAt: null,
  payload: { text: "" },
  parentItemId: null,
};

const env = (sequence: number, type: string, payload: unknown, extra = {}): EventEnvelope => ({
  sequence,
  type,
  schemaVersion: 1,
  occurredAt: 0,
  payload,
  ...extra,
});

const withItem = (): ThreadState => ({
  ...emptyThread,
  status: "ready",
  thread,
  items: { [itemId]: item },
});

describe("shell events", () => {
  it("applies in order and ignores a sequence it already applied", () => {
    const created = env(1, "thread.created", { thread });
    const once = applyShellEvents(emptyShell, [created]);
    expect(Object.keys(once.threads)).toEqual([threadId]);
    const renamed = env(2, "thread.renamed", { threadId, title: "New" });
    const twice = applyShellEvents(applyShellEvents(once, [renamed]), [renamed, created]);
    expect(twice.threads[threadId]?.title).toBe("New");
    expect(twice.sequence).toBe(2);
  });

  it("shows a project's new name (decision 349)", () => {
    const projectId = thread.projectId;
    const before = {
      ...emptyShell,
      projects: { [projectId]: { id: projectId, name: "app" } },
    } as unknown as typeof emptyShell;
    const next = applyShellEvents(before, [
      env(1, "project.renamed", { projectId, name: "Atlas" }),
    ]);
    expect(next.projects[projectId]?.name).toBe("Atlas");
  });

  it("skips event types from a newer server instead of failing", () => {
    const next = applyShellEvents(emptyShell, [env(1, "thread.teleported", { anything: true })]);
    expect(next.sequence).toBe(1);
    expect(next.threads).toEqual({});
  });

  it("follows the board every thread shows (decision 190)", () => {
    const board = {
      version: 1,
      tiles: [
        { id: "t", x: 0, y: 0, w: 6, h: 12, modules: [{ id: "m", kind: "chat" }], active: 0 },
      ],
    };
    expect(emptyShell.board).toBeNull();
    const next = applyShellEvents(emptyShell, [env(1, "board.changed", { board })]);
    expect(next.board).toEqual(board);
  });

  it("follows a project's defaults for new threads (decision 246)", () => {
    const projectId = thread.projectId;
    const project = {
      id: projectId,
      name: "p",
      rootPath: "/p",
      sortOrder: 0,
      defaultInstanceId: null,
      board: null,
      threadDefaults: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const threadDefaults = { model: "m", effort: null, runtimeMode: "auto-edit", startIn: null };
    const next = applyShellEvents(emptyShell, [
      env(1, "project.created", { project }),
      env(2, "project.threadDefaultsChanged", {
        projectId,
        instanceId: thread.instanceId,
        threadDefaults,
      }),
    ]);
    expect(next.projects[projectId]).toMatchObject({
      defaultInstanceId: thread.instanceId,
      threadDefaults,
    });
  });

  it("a worktree that fell back to the project folder is cleared", () => {
    const withTree = { ...thread, worktree: { path: "", branch: "b", state: "creating" as const } };
    const next = applyShellEvents(emptyShell, [
      env(1, "thread.created", { thread: withTree }),
      env(2, "thread.worktreeUpdated", { threadId, worktree: null }),
    ]);
    expect(next.threads[threadId]?.worktree).toBeNull();
  });
});

describe("live text", () => {
  it("extends the known prefix and ignores duplicates", () => {
    let s = applyLiveText(withItem(), itemId, 0, "Hello ");
    s = applyLiveText(s, itemId, 6, "world");
    s = applyLiveText(s, itemId, 0, "Hello ");
    expect(itemText(s, itemId)).toBe("Hello world");
  });

  it("skips a chunk past a gap until a persisted update fills it", () => {
    let s = applyLiveText(withItem(), itemId, 0, "ab");
    s = applyLiveText(s, itemId, 5, "zz");
    expect(itemText(s, itemId)).toBe("ab");
    s = applyThreadEvents(s, [
      env(1, "item.updated", { itemId, threadId, status: "running", payload: { text: "abcdef" } }),
    ]);
    expect(itemText(s, itemId)).toBe("abcdef");
    expect(s.liveText[itemId]).toBeUndefined();
  });

  it("keeps live text that is ahead of a persisted update", () => {
    let s = applyLiveText(withItem(), itemId, 0, "abcdef");
    s = applyThreadEvents(s, [
      env(1, "item.updated", { itemId, threadId, status: "running", payload: { text: "abc" } }),
    ]);
    expect(itemText(s, itemId)).toBe("abcdef");
  });
});

describe("pending sends", () => {
  it("disappear when the run they created is queued", () => {
    const commandId = `cmd_${u(9)}` as CommandId;
    const start: ThreadState = {
      ...withItem(),
      pendingSends: [{ commandId, text: "hi", createdAt: 0, error: null }],
    };
    const queued = env(
      1,
      "run.queued",
      {
        run: {
          id: runId,
          threadId,
          ordinal: 1,
          author: "user",
          userMessageId: null,
          status: "queued",
          attempt: 0,
          startedAt: null,
          endedAt: null,
          failure: null,
          stopRequestedAt: null,
          recoveries: 0,
          checkpointState: "none",
          rolledBackAt: null,
          retryAt: null,
          startup: null,
          createdAt: 0,
        },
        message: null,
      },
      { commandId },
    );
    expect(applyThreadEvents(start, [queued]).pendingSends).toEqual([]);
  });
});

describe("workspace events", () => {
  const run = {
    id: runId,
    threadId,
    ordinal: 1,
    author: "user" as const,
    userMessageId: null,
    status: "completed" as const,
    attempt: 1,
    startedAt: 0,
    endedAt: 1,
    failure: null,
    stopRequestedAt: null,
    recoveries: 0,
    checkpointState: "none" as const,
    rolledBackAt: null,
    retryAt: null,
    startup: null,
    createdAt: 0,
  };
  const checkpointId = `chk_${u(6)}`;

  it("tracks a run's checkpoint, bumps the workspace version, and hides rolled-back runs", () => {
    const start: ThreadState = { ...withItem(), runs: { [runId]: run } };
    const pending = env(1, "checkpoint.pending", {
      checkpoint: {
        id: checkpointId,
        threadId,
        runId,
        status: "pending",
        skipped: [],
        error: null,
        createdAt: 0,
      },
    });
    const captured = env(2, "checkpoint.captured", {
      checkpointId,
      threadId,
      runId,
      parentId: null,
      commit: "c",
      tree: "t",
      skipped: [{ path: "big.bin", reason: "too-large" }],
    });
    const afterPending = applyThreadEvents(start, [pending]);
    expect(afterPending.runs[runId]?.checkpointState).toBe("pending");
    const afterCapture = applyThreadEvents(afterPending, [captured]);
    expect(afterCapture.runs[runId]?.checkpointState).toBe("captured");
    expect(afterCapture.checkpoints[checkpointId as never]?.skipped).toHaveLength(1);
    expect(afterCapture.workspaceVersion).toBeGreaterThan(start.workspaceVersion);

    const rolled = applyThreadEvents(afterCapture, [
      env(3, "run.rolledBack", { threadId, runIds: [runId], rolledBackAt: 9 }),
    ]);
    expect(rolled.runs[runId]?.rolledBackAt).toBe(9);
  });

  it("follows a worktree and removes a deleted thread from the shell", () => {
    const shell = applyShellEvents(emptyShell, [env(1, "thread.created", { thread })]);
    const worktree = { path: "/w/app.worktrees/x", branch: "x", state: "ready" };
    const updated = applyShellEvents(shell, [
      env(2, "thread.worktreeUpdated", { threadId, worktree }),
    ]);
    expect(updated.threads[threadId]?.worktree).toEqual(worktree);
    const deleted = applyShellEvents(updated, [
      env(3, "thread.deleted", { threadId, deletedAt: 1 }),
    ]);
    expect(deleted.threads[threadId]).toBeUndefined();
  });

  it("follows a thread being settled and brought back (decision 214)", () => {
    const shell = applyShellEvents(emptyShell, [env(1, "thread.created", { thread })]);
    const settled = applyShellEvents(shell, [env(2, "thread.settled", { threadId, settledAt: 7 })]);
    expect(settled.threads[threadId]?.settledAt).toBe(7);
    const back = applyShellEvents(settled, [
      env(3, "thread.settled", { threadId, settledAt: null }),
    ]);
    expect(back.threads[threadId]?.settledAt).toBeNull();
  });
});

describe("scheduled tasks in the shell (M8)", () => {
  const scheduleId = `sch_${u(6)}`;
  const schedule = {
    id: scheduleId,
    projectId: thread.projectId,
    label: "Nightly",
    prompt: "check",
    recurrence: { kind: "interval", everyMinutes: 60 },
    timeZone: "UTC",
    threadId: null,
    instanceId: null,
    enabled: true,
    nextRunAt: 100,
    lastRunAt: null,
    lastThreadId: null,
    lastError: null,
    createdAt: 0,
  };

  it("adds, fires, edits and deletes a schedule; removing its project removes it", () => {
    let shell = applyShellEvents(emptyShell, [env(1, "schedule.created", { schedule })]);
    shell = applyShellEvents(shell, [
      env(2, "schedule.fired", {
        scheduleId,
        at: 100,
        threadId,
        runId,
        error: null,
        nextRunAt: 200,
        enabled: true,
      }),
    ]);
    expect(Object.values(shell.schedules)[0]).toMatchObject({
      lastRunAt: 100,
      lastThreadId: threadId,
      nextRunAt: 200,
    });
    // A run that could not start keeps the last thread it went to.
    shell = applyShellEvents(shell, [
      env(3, "schedule.fired", {
        scheduleId,
        at: 200,
        threadId: null,
        runId: null,
        error: "instance_disabled",
        nextRunAt: 300,
        enabled: true,
      }),
      env(4, "schedule.updated", { scheduleId, patch: { label: "Hourly" } }),
    ]);
    expect(Object.values(shell.schedules)[0]).toMatchObject({
      label: "Hourly",
      lastThreadId: threadId,
      lastError: "instance_disabled",
    });
    const removed = applyShellEvents(shell, [
      env(5, "project.removed", { projectId: thread.projectId, removedAt: 1 }),
    ]);
    expect(removed.schedules).toEqual({});
    const deleted = applyShellEvents(shell, [env(5, "schedule.deleted", { scheduleId })]);
    expect(deleted.schedules).toEqual({});
  });
});

describe("custom modules in the shell (decision 319)", () => {
  const module = (n: number, name: string) => ({
    id: `mod_${u(20 + n)}`,
    name,
    icon: "box",
    size: { w: 3, h: 6 },
    min: { w: 2, h: 2 },
    page: "a".repeat(64),
    reads: [],
    threadId: null,
    createdAt: 1,
    updatedAt: 1,
  });

  it("keeps the list by name as modules are saved, renamed and deleted", () => {
    const weather = module(1, "Weather");
    let shell = shellFromSnapshot(
      {
        server: { appVersion: "1", protocolVersion: 1, platform: "darwin", buildKind: "dev" },
        projects: [],
        threads: [],
        instances: [],
        actions: [],
        themes: [],
        schedules: [],
        board: null,
        modules: [weather],
      } as never,
      1,
    );
    expect(shell.modules.map((m) => m.name)).toEqual(["Weather"]);
    shell = applyShellEvents(shell, [env(2, "module.saved", { module: module(2, "Alarms") })]);
    expect(shell.modules.map((m) => m.name)).toEqual(["Alarms", "Weather"]);
    shell = applyShellEvents(shell, [
      env(3, "module.saved", { module: { ...weather, page: "b".repeat(64) } }),
    ]);
    expect(shell.modules.map((m) => m.page[0])).toEqual(["a", "b"]);
    shell = applyShellEvents(shell, [
      env(4, "module.renamed", { moduleId: weather.id, name: "Apples", at: 9 }),
    ]);
    expect(shell.modules.map((m) => [m.name, m.updatedAt])).toEqual([
      ["Alarms", 1],
      ["Apples", 9],
    ]);
    shell = applyShellEvents(shell, [env(5, "module.removed", { moduleId: weather.id })]);
    expect(shell.modules.map((m) => m.name)).toEqual(["Alarms"]);
  });
});

describe("a run's startup step", () => {
  const run = {
    id: runId,
    threadId,
    ordinal: 1,
    author: "user" as const,
    userMessageId: null,
    status: "running" as const,
    attempt: 1,
    startedAt: 0,
    endedAt: null,
    failure: null,
    stopRequestedAt: null,
    recoveries: 0,
    checkpointState: "none" as const,
    rolledBackAt: null,
    retryAt: null,
    startup: null,
    createdAt: 0,
  };
  const start: ThreadState = { ...withItem(), runs: { [runId]: run } };

  it("follows what the provider reports until it answers", () => {
    const connecting = applyThreadEvents(start, [
      env(1, "run.startupChanged", { runId, threadId, startup: "connecting" }),
    ]);
    expect(connecting.runs[runId]?.startup).toBe("connecting");
    const answered = applyThreadEvents(connecting, [
      env(2, "run.startupChanged", { runId, threadId, startup: null }),
    ]);
    expect(answered.runs[runId]?.startup).toBeNull();
  });

  it("does not carry over to the run's next attempt", () => {
    const next = applyThreadEvents(
      { ...start, runs: { [runId]: { ...run, startup: "connecting" } } },
      [env(1, "run.attemptStarted", { runId, threadId, attempt: 2 })],
    );
    expect(next.runs[runId]).toMatchObject({ status: "starting", attempt: 2, startup: null });
  });
});
