import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { RunId, ThreadId } from "@codeforge/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHarness } from "./testing/harness.ts";
import { createWorkspacePort, replayFiles } from "./workspace/port.ts";

// Real git repositories and processes: allow for a busy machine running the whole suite.
vi.setConfig({ testTimeout: 30_000 });

let base: string;
let root: string;

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });

beforeEach(async () => {
  // Real path: on macOS the temp folder is behind a symlink (/var -> /private/var), and git
  // reports worktree paths resolved.
  base = await realpath(await mkdtemp(path.join(tmpdir(), "cf-ws-")));
  root = path.join(base, "app");
  await mkdir(root);
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.email", "test@example.invalid");
  sh(root, "config", "user.name", "Test");
  sh(root, "config", "core.autocrlf", "false");
  await writeFile(path.join(root, "readme.md"), "hello\n");
  sh(root, "add", "-A");
  sh(root, "commit", "-q", "-m", "init");
});
afterEach(async () => {
  await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const gitHarness = (options: Parameters<typeof createHarness>[0] = {}) =>
  createHarness({ workspace: createWorkspacePort(), replayFiles, ...options });

const has = (file: string, dir = root) => existsSync(path.join(dir, file));

function runIdsOf(h: Awaited<ReturnType<typeof createHarness>>, threadId: ThreadId): RunId[] {
  return h.store.read.runsOf(threadId).map((r) => r.id);
}

/** The text of the last assistant reply in the thread. */
function lastReply(h: Awaited<ReturnType<typeof createHarness>>, threadId: ThreadId): string {
  const row = h.sqlite
    .prepare(
      "SELECT payload FROM items WHERE thread_id = ? AND kind = 'assistant-text' ORDER BY sequence DESC LIMIT 1",
    )
    .get(threadId);
  return (JSON.parse(String(row?.payload)) as { text: string }).text;
}

describe("checkpoints", () => {
  it("captures a baseline and one checkpoint per run; the queue waits for each capture", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    h.send(threadId, "/edit a.txt");
    h.send(threadId, "/edit b.txt");
    await h.settle();
    const checkpoints = h.sqlite
      .prepare(
        "SELECT run_id, status FROM checkpoints WHERE thread_id = ? ORDER BY created_at, rowid",
      )
      .all(threadId);
    expect(checkpoints.map((c) => c.status)).toEqual(["captured", "captured", "captured"]);
    expect(checkpoints[0]?.run_id).toBeNull();
    const [first, second] = runIdsOf(h, threadId);
    expect(h.store.read.run(first as RunId)?.checkpointState).toBe("captured");
    // The second run began only after the first run's checkpoint was committed.
    const order = h.events.map((e) => `${e.type}:${e.runId ?? ""}`);
    expect(order.indexOf(`checkpoint.captured:${first}`)).toBeLessThan(
      order.indexOf(`run.attemptStarted:${second}`),
    );
    // Hidden refs only: the user's branch, index and status are untouched.
    expect(
      sh(root, "for-each-ref", "--format=%(refname)", "refs/codeforge").split("\n").filter(Boolean),
    ).toHaveLength(3);
    expect(sh(root, "log", "--oneline").trim().split("\n")).toHaveLength(1);
    expect(sh(root, "diff", "--cached", "--name-only")).toBe("");
  });

  it("records the folder as unavailable when it is not a git repository; runs are unaffected", async () => {
    const plain = path.join(base, "plain");
    await import("node:fs/promises").then((fs) => fs.mkdir(plain));
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(plain));
    h.send(threadId, "hello");
    await h.settle();
    expect(h.store.read.lastRun(threadId)).toMatchObject({
      status: "completed",
      checkpointState: "none",
    });
    expect(h.store.read.baselineCheckpoint(threadId)?.status).toBe("unavailable");
  });
});

describe("S31 — rollback with conversation", () => {
  it("restores files, hides later runs, and the agent no longer remembers them", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    for (const n of [1, 2, 3, 4, 5]) h.send(threadId, `/edit f${n}.txt`);
    await h.settle();
    expect([1, 2, 3, 4, 5].every((n) => has(`f${n}.txt`))).toBe(true);
    const runs = runIdsOf(h, threadId);

    const result = h.client({
      type: "checkpoint.rollback",
      payload: { threadId, targetRunId: runs[2] as RunId, position: "before" },
    });
    expect(result.status).toBe("accepted");
    await h.settle();

    expect([has("f1.txt"), has("f2.txt"), has("f3.txt"), has("f4.txt"), has("f5.txt")]).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    const hidden = h.store.read.runsOf(threadId).map((r) => r.rolledBackAt !== null);
    expect(hidden).toEqual([false, false, true, true, true]);
    expect(h.events.some((e) => e.type === "checkpoint.restored")).toBe(true);

    h.send(threadId, "/recall");
    await h.settle();
    const reply = lastReply(h, threadId);
    expect(reply).toContain("/edit f1.txt");
    expect(reply).toContain("/edit f2.txt");
    expect(reply).not.toContain("f3.txt");
  });

  it("rolling back to before the first run returns to the baseline with a fresh conversation", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    h.send(threadId, "/edit one.txt");
    await h.settle();
    const [first] = runIdsOf(h, threadId);
    h.client({
      type: "checkpoint.rollback",
      payload: { threadId, targetRunId: first as RunId, position: "before" },
    });
    await h.settle();
    expect(has("one.txt")).toBe(false);
    expect(
      h.store.read.nativeSession(
        threadId,
        h.store.read.thread(threadId)?.instanceId ?? ("" as never),
      ),
    ).toBeNull();
    h.send(threadId, "/recall");
    await h.settle();
    expect(lastReply(h, threadId)).toBe("This conversation has no earlier messages.");
  });
});

describe("editing a message — conversation-only rewind (decision 378)", () => {
  it("hides the runs from that message on and leaves the files as they are", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    for (const n of [1, 2, 3]) h.send(threadId, `/edit f${n}.txt`);
    await h.settle();
    const runs = runIdsOf(h, threadId);
    expect(
      h.client({
        type: "checkpoint.rollback",
        payload: {
          threadId,
          targetRunId: runs[1] as RunId,
          position: "before",
          restoreFiles: false,
        },
      }).status,
    ).toBe("accepted");
    await h.settle();
    expect([has("f1.txt"), has("f2.txt"), has("f3.txt")]).toEqual([true, true, true]);
    expect(h.store.read.runsOf(threadId).map((r) => r.rolledBackAt !== null)).toEqual([
      false,
      true,
      true,
    ]);
    expect(h.events.some((e) => e.type === "checkpoint.restored")).toBe(false);
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({
      textKey: "notice.conversationRewound",
    });

    h.send(threadId, "/recall");
    await h.settle();
    const reply = lastReply(h, threadId);
    expect(reply).toContain("/edit f1.txt");
    expect(reply).not.toContain("f2.txt");
  });

  it("works in a folder without git, where there are no checkpoints", async () => {
    const plain = path.join(base, "plain");
    await mkdir(plain);
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(plain));
    h.send(threadId, "wrong thread");
    await h.settle();
    const [first] = runIdsOf(h, threadId);
    const payload = { threadId, targetRunId: first as RunId, position: "before" as const };
    // Restoring files needs a checkpoint; the conversation alone does not.
    expect(h.client({ type: "checkpoint.rollback", payload })).toMatchObject({
      status: "rejected",
      error: { code: "checkpoint_missing" },
    });
    expect(
      h.client({ type: "checkpoint.rollback", payload: { ...payload, restoreFiles: false } })
        .status,
    ).toBe("accepted");
    await h.settle();
    expect(h.store.read.run(first as RunId)?.rolledBackAt).not.toBeNull();
    h.send(threadId, "/recall");
    await h.settle();
    expect(lastReply(h, threadId)).toBe("This conversation has no earlier messages.");
  });
});

describe("S32 — rollback refused without conversation rollback", () => {
  it("rejects before touching files, and restore-files-only works with a notice", async () => {
    const h = await gitHarness({ capabilities: { rollback: "none" } });
    const threadId = await h.thread(await h.project(root));
    h.send(threadId, "/edit a.txt");
    h.send(threadId, "/edit b.txt");
    await h.settle();
    const [first] = runIdsOf(h, threadId);
    expect(
      h.client({
        type: "checkpoint.rollback",
        payload: { threadId, targetRunId: first as RunId, position: "after" },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "capability_unsupported" } });
    expect(has("b.txt")).toBe(true);

    const checkpoint = h.store.read.checkpointOfRun(first as RunId);
    expect(
      h.client({
        type: "checkpoint.restoreFiles",
        payload: { threadId, checkpointId: checkpoint?.id as never },
      }).status,
    ).toBe("accepted");
    await h.settle();
    expect([has("a.txt"), has("b.txt")]).toEqual([true, false]);
    // The conversation is untouched: no run was hidden, and a notice says so.
    expect(h.store.read.runsOf(threadId).every((r) => r.rolledBackAt === null)).toBe(true);
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({ textKey: "notice.filesRestored" });
  });
});

describe("S33 — dirty tree guard", () => {
  it("refuses while local edits exist, listing them, and proceeds once confirmed", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    h.send(threadId, "/edit a.txt");
    h.send(threadId, "/edit b.txt");
    await h.settle();
    const [first] = runIdsOf(h, threadId);
    await writeFile(path.join(root, "readme.md"), "edited by hand\n");

    h.client({
      type: "checkpoint.rollback",
      payload: { threadId, targetRunId: first as RunId, position: "after" },
    });
    await h.settle();
    expect(has("b.txt")).toBe(true);
    expect(await readFile(path.join(root, "readme.md"), "utf8")).toBe("edited by hand\n");
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId);
    const payload = JSON.parse(String(notice?.payload)) as {
      code: string;
      params: { error: string };
    };
    expect(payload.code).toBe("dirty_worktree");
    expect(payload.params.error).toContain("readme.md");

    h.client({
      type: "checkpoint.rollback",
      payload: {
        threadId,
        targetRunId: first as RunId,
        position: "after",
        discardLocalChanges: true,
      },
    });
    await h.settle();
    expect(has("b.txt")).toBe(false);
    expect(await readFile(path.join(root, "readme.md"), "utf8")).toBe("hello\n");
  });

  it("rejects while a run is active or a capture is pending", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    h.send(threadId, "/slow");
    await h.advance(400);
    const [first] = runIdsOf(h, threadId);
    expect(
      h.client({
        type: "checkpoint.rollback",
        payload: { threadId, targetRunId: first as RunId, position: "before" },
      }),
    ).toMatchObject({ status: "rejected", error: { code: "thread_busy" } });
    await h.settle();
  });
});

describe("S34 — worktree thread", () => {
  it("creates the worktree next to the project; the agent works there; delete removes it", async () => {
    const h = await gitHarness();
    const projectId = await h.project(root);
    const threadId = await h.thread(projectId, { kind: "new-worktree", branchName: "feature/x" });
    h.send(threadId, "/edit in-worktree.txt");
    await h.settle();
    const worktree = h.store.read.thread(threadId)?.worktree;
    expect(worktree).toMatchObject({ state: "ready", branch: "feature/x" });
    const wt = worktree?.path ?? "";
    expect(path.dirname(path.dirname(wt))).toBe(base);
    expect(wt.startsWith(root + path.sep)).toBe(false);
    expect(has("in-worktree.txt", wt)).toBe(true);
    expect(has("in-worktree.txt")).toBe(false);
    expect(sh(wt, "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("feature/x");

    expect(
      h.client({ type: "thread.delete", payload: { threadId, removeWorktree: true, force: true } })
        .status,
    ).toBe("accepted");
    await h.settle();
    expect(existsSync(wt)).toBe(false);
    expect(h.store.read.thread(threadId)).toBeNull();
    expect(sh(root, "for-each-ref", "refs/codeforge")).toBe("");
  });

  it("a worktree that cannot be created fails the thread's runs with the reason", async () => {
    const h = await gitHarness();
    const projectId = await h.project(root);
    sh(root, "branch", "taken");
    const threadId = await h.thread(projectId, { kind: "new-worktree", branchName: "taken" });
    h.send(threadId, "hello");
    await h.settle();
    expect(h.store.read.thread(threadId)?.worktree?.state).toBe("failed");
    expect(h.store.read.lastRun(threadId)).toMatchObject({
      status: "failed",
      failure: { code: "worktree_failed" },
    });
  });
});

describe("commit message suggestions (05 rule 20)", () => {
  it("asks the thread's provider about the change, and lists the files without one", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    const services = h.services();
    await expect(services.call("git.suggestCommitMessage", { threadId })).rejects.toMatchObject({
      code: "validation_failed",
    });
    await writeFile(path.join(root, "readme.md"), "hello again\n");
    await writeFile(path.join(root, "new.txt"), "new\n");
    expect(await services.call("git.suggestCommitMessage", { threadId })).toEqual({
      message: "Update 2 files (replay)\n\nWritten by the replay provider from the change itself.",
      generated: true,
    });
    // Nothing was staged or committed by asking.
    expect(sh(root, "status", "--porcelain")).toContain("?? new.txt");
    expect(sh(root, "rev-list", "--count", "HEAD").trim()).toBe("1");
  });
});

describe("rollback across a compaction (04, compaction)", () => {
  it("is refused when the provider cannot rewind past a compaction, and allowed when it can", async () => {
    for (const canRewind of [false, true]) {
      const h = await gitHarness({ capabilities: { rollbackPastCompaction: canRewind } });
      const threadId = await h.thread(await h.project(root));
      h.send(threadId, "/edit a.txt");
      h.send(threadId, "/compact");
      await h.settle();
      const [first] = runIdsOf(h, threadId);
      const result = h.client({
        type: "checkpoint.rollback",
        payload: { threadId, targetRunId: first as RunId, position: "after" },
      });
      if (canRewind) expect(result.status).toBe("accepted");
      else {
        expect(result).toMatchObject({
          status: "rejected",
          error: { code: "capability_unsupported" },
        });
      }
      await h.settle();
      await h.crashAndRestart();
    }
  });
});

describe("open in editor (10)", () => {
  it("opens files inside the thread's folder only, and says when there is no editor", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    await expect(
      h.services().call("files.openInEditor", { threadId, path: "readme.md" }),
    ).rejects.toMatchObject({ code: "editor_not_found" });
    const opened: [string, number | undefined][] = [];
    const services = h.services({
      openEditor: async (file, line) => {
        opened.push([file, line]);
      },
    });
    await services.call("files.openInEditor", { threadId, path: "readme.md", line: 3 });
    expect(opened).toEqual([[path.join(root, "readme.md"), 3]]);
    await expect(
      services.call("files.openInEditor", { threadId, path: "../outside.txt" }),
    ).rejects.toMatchObject({ code: "path_outside_project" });
  });

  it("opens a link's file in the editor, or on the desktop when it is elsewhere", async () => {
    const h = await gitHarness();
    const threadId = await h.thread(await h.project(root));
    const opened: unknown[] = [];
    const services = h.services({
      openEditor: async (file, line) => void opened.push(["edit", file, line]),
      openOnDesktop: async (how, file) => void opened.push([how, file]),
    });
    const zip = path.join(base, "all.zip");
    await writeFile(zip, "x");
    await services.call("files.openLink", { threadId, path: "readme.md", line: 3 });
    await services.call("files.openLink", { threadId, path: zip });
    expect(opened).toEqual([
      ["edit", path.join(root, "readme.md"), 3],
      ["show", zip],
    ]);
  });
});
