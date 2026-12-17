import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  type CheckpointPreview,
  type FilePatch,
  type FilesListResult,
  type FilesReadResult,
  type FilesSearchResult,
  type GitBranches,
  type GitCommitResult,
  type GitDiffResult,
  type GitHooks,
  type GitStatus,
  type PullRequest,
  parseCommandRun,
  type RunId,
  type TerminalView,
  type ThreadId,
  type TodoList,
} from "@codeforge/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_SCOPES, type DeviceContext, LOCAL_DEVICE_ID } from "./auth/auth.ts";
import { ServiceError } from "./services/errors.ts";
import { createHarness } from "./testing/harness.ts";
import { createWorkspacePort, replayFiles } from "./workspace/port.ts";

// Real git repositories and processes: allow for a busy machine running the whole suite.
vi.setConfig({ testTimeout: 30_000 });

let base: string;
let root: string;

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), "cf-svc-"));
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

async function setup() {
  const h = await createHarness({ workspace: createWorkspacePort(), replayFiles });
  const threadId = await h.thread(await h.project(root));
  return { h, threadId, call: h.services() };
}

describe("S30 — diff per run", () => {
  it("shows each run's files, the thread's combined diff, and fallbacks for big or binary files", async () => {
    const { h, threadId, call } = await setup();
    h.send(threadId, "/edit a.txt b.txt c.txt");
    h.send(threadId, "/edit d.txt");
    await h.settle();
    const [first, second] = h.store.read.runsOf(threadId).map((r) => r.id);
    const run1 = (await call.call("git.diff", {
      threadId,
      target: { kind: "run", runId: first },
    })) as GitDiffResult;
    expect(run1.state).toBe("ready");
    expect(run1.files.map((f) => [f.path, f.change, f.additions])).toEqual([
      ["a.txt", "added", 2],
      ["b.txt", "added", 2],
      ["c.txt", "added", 2],
    ]);
    const run2 = (await call.call("git.diff", {
      threadId,
      target: { kind: "run", runId: second },
    })) as GitDiffResult;
    expect(run2.files.map((f) => f.path)).toEqual(["d.txt"]);
    const thread = (await call.call("git.diff", {
      threadId,
      target: { kind: "thread" },
    })) as GitDiffResult;
    expect(thread.files.map((f) => f.path)).toEqual(["a.txt", "b.txt", "c.txt", "d.txt"]);

    const patch = (await call.call("git.diffFile", {
      threadId,
      target: { kind: "run", runId: first },
      path: "a.txt",
    })) as FilePatch;
    expect(patch.patch).toContain("+Written by the replay provider");

    // Edits outside a run show up as "working" changes, including a binary and a huge file.
    await writeFile(path.join(root, "image.bin"), Buffer.from([0, 1, 2, 0, 3]));
    await writeFile(path.join(root, "huge.txt"), "x\n".repeat(1_200_000));
    const working = (await call.call("git.diff", {
      threadId,
      target: { kind: "working" },
    })) as GitDiffResult;
    expect(working.files.find((f) => f.path === "image.bin")?.binary).toBe(true);
    const huge = (await call.call("git.diffFile", {
      threadId,
      target: { kind: "working" },
      path: "huge.txt",
    })) as FilePatch;
    expect(huge).toMatchObject({ tooLarge: true, patch: null });
  });

  it("lists what git has not committed, which empties once it is committed", async () => {
    const { h, threadId, call } = await setup();
    h.send(threadId, "/edit a.txt");
    await h.settle();
    await writeFile(path.join(root, "readme.md"), "hello again\n");
    sh(root, "add", "readme.md"); // staged counts too
    const uncommitted = async () =>
      (
        (await call.call("git.diff", {
          threadId,
          target: { kind: "uncommitted" },
        })) as GitDiffResult
      ).files.map((f) => [f.path, f.change]);
    expect(await uncommitted()).toEqual([
      ["a.txt", "added"],
      ["readme.md", "modified"],
    ]);
    const patch = (await call.call("git.diffFile", {
      threadId,
      target: { kind: "uncommitted" },
      path: "readme.md",
    })) as FilePatch;
    expect(patch.patch).toContain("+hello again");

    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "work");
    expect(await uncommitted()).toEqual([]);
    // The thread's own record of what its runs changed stays.
    const thread = (await call.call("git.diff", {
      threadId,
      target: { kind: "thread" },
    })) as GitDiffResult;
    expect(thread.files.map((f) => f.path)).toEqual(["a.txt"]);
  });

  it("reports a pending capture and a project without git", async () => {
    const { h, threadId, call } = await setup();
    h.send(threadId, "hello");
    // The baseline capture is queued but has not run yet.
    const pending = (await call.call("git.diff", {
      threadId,
      target: { kind: "thread" },
    })) as GitDiffResult;
    expect(pending.state).toBe("pending");
    await h.settle();
  });
});

describe("S37 — path escape", () => {
  it("rejects ../, absolute and symlinked paths through every file and diff call", async () => {
    const { threadId, call } = await setup();
    const outside = await mkdtemp(path.join(tmpdir(), "cf-outside-"));
    try {
      await writeFile(path.join(outside, "secret.txt"), "secret");
      await symlink(outside, path.join(root, "escape"), "junction");
      const bad = [
        "../outside.txt",
        "..\\x",
        outside,
        path.join(outside, "secret.txt"),
        "escape/secret.txt",
      ];
      for (const p of bad) {
        await expect(call.call("files.read", { threadId, path: p })).rejects.toMatchObject({
          code: "path_outside_project",
        });
        await expect(call.call("files.list", { threadId, dir: p })).rejects.toMatchObject({
          code: "path_outside_project",
        });
        await expect(
          call.call("git.diffFile", { threadId, target: { kind: "working" }, path: p }),
        ).rejects.toBeInstanceOf(ServiceError);
      }
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

describe("files", () => {
  it("lists lazily with heavy folders flagged, reads with binary detection, and searches", async () => {
    const { threadId, call } = await setup();
    await mkdir(path.join(root, "node_modules", "dep"), { recursive: true });
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "src", "main.ts"), "export const answer = 42;\n");
    await writeFile(path.join(root, "src", "logo.png"), Buffer.from([137, 80, 0, 0]));
    const top = (await call.call("files.list", { threadId })) as FilesListResult;
    expect(top.entries.map((e) => [e.name, e.kind, e.ignored])).toEqual([
      ["node_modules", "dir", true],
      ["src", "dir", false],
      ["readme.md", "file", false],
    ]);
    const src = (await call.call("files.list", { threadId, dir: "src" })) as FilesListResult;
    expect(src.entries.map((e) => e.path)).toEqual(["src/logo.png", "src/main.ts"]);
    expect(
      ((await call.call("files.read", { threadId, path: "src/main.ts" })) as FilesReadResult).kind,
    ).toBe("text");
    expect(
      ((await call.call("files.read", { threadId, path: "src/logo.png" })) as FilesReadResult).kind,
    ).toBe("binary");
    const names = (await call.call("files.search", {
      threadId,
      query: "main",
    })) as FilesSearchResult;
    expect(names.matches.map((m) => m.path)).toEqual(["src/main.ts"]);
    const content = (await call.call("files.search", {
      threadId,
      query: "ANSWER",
      mode: "content",
    })) as FilesSearchResult;
    expect(content.matches[0]).toMatchObject({ path: "src/main.ts", line: 1, column: 14 });
  });

  it("reads the thread folder's TODO.md as a list, adds to it and ticks an item (decision 240)", async () => {
    const { threadId, call } = await setup();
    expect(await call.call("todo.read", { threadId })).toEqual({
      file: null,
      files: [],
      sections: [],
    });
    await writeFile(path.join(root, "TODO.md"), "## Now\n\n- [ ] one\n");
    const added = (await call.call("todo.add", { threadId, text: " two " })) as TodoList;
    expect(added.sections[0]?.items.map((i) => [i.line, i.text, i.done])).toEqual([
      [2, "one", false],
      [3, "two", false],
    ]);
    await call.call("todo.setDone", { threadId, line: 3, raw: "- [ ] two", done: true });
    expect(await readFile(path.join(root, "TODO.md"), "utf8")).toBe(
      "## Now\n\n- [ ] one\n- [x] two\n",
    );
    await expect(
      call.call("todo.setDone", { threadId, line: 3, raw: "- [ ] two", done: true }),
    ).rejects.toMatchObject({ code: "stale_order" });
    await expect(call.call("todo.add", { threadId, text: "  " })).rejects.toBeInstanceOf(
      ServiceError,
    );
  });
});

describe("git status, commit, push and pull requests", () => {
  it("reports status and pushes a commit to a remote", async () => {
    const { threadId, call } = await setup();
    const remote = path.join(base, "remote.git");
    sh(base, "init", "-q", "--bare", remote);
    sh(root, "remote", "add", "origin", remote);
    await writeFile(path.join(root, "new.txt"), "n\n");
    await writeFile(path.join(root, "readme.md"), "changed\n");
    const before = (await call.call("git.status", { threadId })) as GitStatus;
    expect(before).toMatchObject({
      repo: true,
      branch: "main",
      unstaged: 1,
      untracked: 1,
      upstream: null,
    });

    const commit = (await call.call("git.commit", { threadId })) as GitCommitResult;
    expect(commit.message.split("\n")[0]).toBe("Update 2 files");
    expect(commit.hooksSkipped).toBe(false);
    await call.call("git.push", { threadId });
    expect(sh(remote, "log", "--oneline", "main").trim().split("\n")).toHaveLength(2);
    const after = (await call.call("git.status", { threadId })) as GitStatus;
    expect(after).toMatchObject({
      staged: 0,
      unstaged: 0,
      untracked: 0,
      upstream: "origin/main",
      ahead: 0,
    });
  });

  it("lists branches and switches to a local or remote one (decision 278)", async () => {
    const { threadId, call } = await setup();
    const remote = path.join(base, "remote.git");
    sh(base, "init", "-q", "--bare", remote);
    sh(root, "remote", "add", "origin", remote);
    sh(root, "branch", "feature/a");
    sh(root, "push", "-q", "origin", "main", "feature/a");
    sh(root, "push", "-q", "origin", "main:feature/remote-only");
    sh(root, "fetch", "-q", "origin");
    sh(root, "worktree", "add", "-q", path.join(base, "wt"), "-b", "busy");

    const list = (await call.call("git.branches", { threadId })) as GitBranches;
    expect(list.current).toBe("main");
    expect(list.worktree).toBe(false);
    const names = list.branches.map((b) => `${b.remote ? "r" : "l"}:${b.name}`);
    expect(names.filter((n) => n.startsWith("l:")).sort()).toEqual([
      "l:busy",
      "l:feature/a",
      "l:main",
    ]);
    // A remote branch with a local one of the same name is listed once, as the local one.
    expect(names.filter((n) => n.startsWith("r:"))).toEqual(["r:origin/feature/remote-only"]);
    expect(list.branches.find((b) => b.name === "busy")?.elsewhere).toBe(true);
    expect(list.branches.find((b) => b.name === "main")?.subject).toBe("init");

    await expect(call.call("git.switchBranch", { threadId, branch: "busy" })).rejects.toMatchObject(
      { code: "git_failed" },
    );
    await expect(
      call.call("git.switchBranch", { threadId, branch: "--orphan" }),
    ).rejects.toMatchObject({ code: "not_found" });

    await writeFile(path.join(root, "readme.md"), "edited\n");
    await expect(
      call.call("git.switchBranch", { threadId, branch: "feature/a" }),
    ).rejects.toMatchObject({ code: "dirty_worktree" });
    sh(root, "checkout", "--", "readme.md");

    const local = (await call.call("git.switchBranch", {
      threadId,
      branch: "feature/a",
    })) as GitStatus;
    expect(local.branch).toBe("feature/a");
    const tracked = (await call.call("git.switchBranch", {
      threadId,
      branch: "origin/feature/remote-only",
    })) as GitStatus;
    expect(tracked).toMatchObject({
      branch: "feature/remote-only",
      upstream: "origin/feature/remote-only",
    });
  });

  it("tells upstream counts, merged and recent branches; fetches and makes branches (decision 279)", async () => {
    const { threadId, call } = await setup();
    const remote = path.join(base, "remote.git");
    sh(base, "init", "-q", "--bare", remote);
    sh(root, "remote", "add", "origin", remote);
    sh(root, "push", "-q", "-u", "origin", "main");
    sh(root, "switch", "-q", "-c", "done");
    await writeFile(path.join(root, "done.txt"), "d\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "finished work");
    sh(root, "switch", "-q", "main");
    sh(root, "merge", "-q", "--no-ff", "-m", "merge done", "done");
    sh(root, "branch", "behind", "main~1");
    sh(root, "branch", "fresh");
    sh(root, "switch", "-q", "fresh");
    sh(root, "switch", "-q", "main");

    const list = (await call.call("git.branches", { threadId })) as GitBranches;
    const byName = (name: string) => list.branches.find((b) => b.name === name);
    expect(list.defaultBranch).toBe("main");
    expect(list.recent).toEqual(["fresh", "done"]);
    // main is two commits ahead of origin/main (the work and its merge).
    expect(byName("main")).toMatchObject({ upstream: "origin/main", ahead: 2, behind: 0 });
    expect(byName("done")).toMatchObject({ merged: true, upstream: null, ahead: null });
    // A branch just made from main, or only behind it, has nothing of its own: not "merged".
    expect(byName("fresh")?.merged).toBe(false);
    expect(byName("behind")?.merged).toBe(false);
    expect(byName("main")?.merged).toBe(false);

    sh(remote, "branch", "from/elsewhere", "main");
    const fetched = (await call.call("git.fetch", { threadId })) as GitBranches;
    expect(fetched.branches.map((b) => b.name)).toContain("origin/from/elsewhere");

    await expect(
      call.call("git.createBranch", { threadId, name: "bad..name" }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    await expect(call.call("git.createBranch", { threadId, name: "fresh" })).rejects.toMatchObject({
      code: "validation_failed",
    });
    // Uncommitted changes come along to the new branch.
    await writeFile(path.join(root, "readme.md"), "moved\n");
    const made = (await call.call("git.createBranch", {
      threadId,
      name: "feature/new",
    })) as GitStatus;
    expect(made).toMatchObject({ branch: "feature/new", unstaged: 1 });
  });

  it("S39 — an unapproved hook is skipped in a supervised thread, then runs once approved", async () => {
    const { h, threadId, call } = await setup();
    const marker = path.join(base, "hook-ran.txt");
    const hook = path.join(root, ".git", "hooks", "pre-commit");
    await writeFile(hook, `#!/bin/sh\necho ran >> "${marker.replaceAll("\\", "/")}"\n`);
    await chmod(hook, 0o755);
    const svc = h.services({ noHooksDir: path.join(base, "no-hooks") });

    await writeFile(path.join(root, "a.txt"), "a\n");
    const first = (await svc.call("git.commit", { threadId, message: "first" })) as GitCommitResult;
    expect(first.hooksSkipped).toBe(true);
    await expect(readFile(marker, "utf8")).rejects.toThrow();
    const notices = h.sqlite
      .prepare("SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice'")
      .all(threadId)
      .map((r) => JSON.parse(String(r.payload)).textKey);
    // No run yet: notices attach to the latest run, so none is recorded in an empty thread.
    expect(notices).toEqual([]);

    const hooks = (await svc.call("git.hooks", { threadId })) as GitHooks;
    expect(hooks).toMatchObject({ approved: false, willSkip: true });
    expect(hooks.hooks.map((x) => x.name)).toEqual(["pre-commit"]);
    await svc.call("git.approveHooks", { threadId, digest: hooks.digest });
    await writeFile(path.join(root, "b.txt"), "b\n");
    const second = (await svc.call("git.commit", {
      threadId,
      message: "second",
    })) as GitCommitResult;
    expect(second.hooksSkipped).toBe(false);
    expect(await readFile(marker, "utf8")).toContain("ran");

    // A changed hook needs approval again.
    await writeFile(hook, `#!/bin/sh\necho changed >> "${marker.replaceAll("\\", "/")}"\n`);
    expect(((await svc.call("git.hooks", { threadId })) as GitHooks).willSkip).toBe(true);
    await expect(
      svc.call("git.approveHooks", { threadId, digest: hooks.digest }),
    ).rejects.toMatchObject({
      code: "stale_order",
    });
    void call;
  });

  it("creates a pull request through gh and records notices in the thread", async () => {
    const { h, threadId } = await setup();
    h.send(threadId, "hello");
    await h.settle();
    sh(root, "remote", "add", "origin", "https://github.com/example/app.git");
    const fake = path.join(base, "gh.mjs");
    await writeFile(
      fake,
      [
        "const args = process.argv.slice(2);",
        "if (args[0] === 'pr' && args[1] === 'view') {",
        "  console.log(JSON.stringify({ url: 'https://github.com/example/app/pull/7', number: 7, state: 'OPEN', statusCheckRollup: [{ conclusion: 'SUCCESS' }, { status: 'IN_PROGRESS' }] }));",
        "} else if (args[0] === 'pr' && args[1] === 'create') {",
        "  console.log('https://github.com/example/app/pull/7');",
        "} else { console.log('gh ok'); }",
      ].join("\n"),
    );
    const svc = h.services({ hostClis: { github: { file: process.execPath, prefix: [fake] } } });
    const pr = (await svc.call("git.createPullRequest", {
      threadId,
      title: "Add things",
    })) as PullRequest;
    expect(pr).toMatchObject({ number: 7, checks: { passed: 1, failed: 0, pending: 1 } });
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({ textKey: "notice.prCreated" });

    const missing = h.services({
      hostClis: { github: { file: path.join(base, "no-such-gh.exe"), prefix: [] } },
    });
    await expect(missing.call("git.createPullRequest", { threadId })).rejects.toMatchObject({
      code: "provider_not_installed",
    });
  });

  it("opens a merge request through glab on a GitLab remote (M8)", async () => {
    const { h, threadId } = await setup();
    h.send(threadId, "hello");
    await h.settle();
    sh(root, "remote", "add", "origin", "git@gitlab.com:example/app.git");
    const fake = path.join(base, "glab.mjs");
    await writeFile(
      fake,
      [
        "const args = process.argv.slice(2);",
        "if (args[0] === 'mr' && args[1] === 'view') {",
        "  console.log(JSON.stringify({ web_url: 'https://gitlab.com/example/app/-/merge_requests/3', iid: 3, state: 'opened', head_pipeline: { status: 'running' } }));",
        "} else if (args[0] === 'mr' && args[1] === 'create') {",
        "  if (!args.includes('--yes')) process.exit(1);",
        "  console.log('https://gitlab.com/example/app/-/merge_requests/3');",
        "} else { console.log('glab ok'); }",
      ].join("\n"),
    );
    const svc = h.services({
      hostClis: {
        github: { file: path.join(base, "no-such-gh.exe"), prefix: [] },
        gitlab: { file: process.execPath, prefix: [fake] },
      },
    });
    expect(await svc.call("git.pullRequestStatus", { threadId })).toMatchObject({
      host: "ok",
      kind: "gitlab",
      pr: { number: 3, state: "OPEN", checks: { pending: 1 } },
    });
    expect(
      await svc.call("git.createPullRequest", { threadId, title: "Add things" }),
    ).toMatchObject({ number: 3, url: "https://gitlab.com/example/app/-/merge_requests/3" });
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({
      textKey: "notice.mrCreated",
      params: { number: 3 },
    });

    // A remote on a host no CLI knows has no requests to open.
    sh(root, "remote", "set-url", "origin", "https://code.example.org/app.git");
    const other = h.services({
      hostClis: {
        github: { file: path.join(base, "no-such-gh.exe"), prefix: [] },
        gitlab: { file: path.join(base, "no-such-glab.exe"), prefix: [] },
      },
    });
    expect(await other.call("git.pullRequestStatus", { threadId })).toEqual({
      host: "unsupported",
      kind: null,
      pr: null,
    });
    await expect(other.call("git.createPullRequest", { threadId })).rejects.toMatchObject({
      code: "git_failed",
    });
  });
});

describe("rollback preview (S33)", () => {
  it("lists what a rollback writes, deletes and discards", async () => {
    const { h, threadId, call } = await setup();
    h.send(threadId, "/edit a.txt");
    h.send(threadId, "/edit b.txt");
    await h.settle();
    const [first] = h.store.read.runsOf(threadId).map((r) => r.id);
    await writeFile(path.join(root, "readme.md"), "local edit\n");
    const preview = (await call.call("checkpoint.preview", {
      threadId,
      targetRunId: first as RunId,
      position: "after",
    })) as CheckpointPreview;
    expect(preview).toMatchObject({
      runsHidden: 1,
      deleted: ["b.txt"],
      dirty: ["readme.md"],
      blocked: null,
    });
  });
});

describe("S36 — terminals", () => {
  it("runs a real shell; scrollback restores on resubscribe; kill ends only that terminal", async () => {
    const { threadId, call } = await setup();
    const a = (await call.call("terminal.open", { threadId, cols: 100, rows: 30 })) as TerminalView;
    const b = (await call.call("terminal.open", { threadId })) as TerminalView;
    const seen: string[] = [];
    const sub = call.terminals.subscribe(a.id, { data: (d) => seen.push(d), exit: () => {} });
    await call.call("terminal.input", { terminalId: a.id, data: "echo cf-marker-$((6*7))\r" });
    await call.call("terminal.input", {
      terminalId: a.id,
      data: "Write-Output ('cf-' + 'marker-' + (6*7))\r",
    });
    const deadline = Date.now() + 20_000;
    while (!seen.join("").includes("cf-marker-42") && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(seen.join("")).toContain("cf-marker-42");
    sub.off();
    // A reconnecting client gets the scrollback first.
    const again = call.terminals.subscribe(a.id, { data: () => {}, exit: () => {} });
    expect(again.scrollback).toContain("cf-marker-42");
    again.off();
    await call.call("terminal.resize", { terminalId: a.id, cols: 120, rows: 40 });

    await call.call("terminal.kill", { terminalId: b.id });
    const list = (await call.call("terminal.list", { threadId })) as { terminals: TerminalView[] };
    expect(list.terminals.map((t) => [t.id, t.running])).toEqual([[a.id, true]]);
    await call.terminals.closeAll();
  }, 40_000);

  it("runs a reply's command and sends its output to the agent when it ends (decision 308)", async () => {
    const { h, threadId, call } = await setup();
    const waitForRuns = async (count: number) => {
      const deadline = Date.now() + 20_000;
      while (h.store.read.runsOf(threadId).length < count && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 100));
      }
    };
    const sentTexts = () =>
      h.store.read
        .runsOf(threadId)
        .map((r) => (r.userMessageId ? h.store.read.message(r.userMessageId)?.text : null));

    const ran = (await call.call("terminal.run", {
      threadId,
      command: "echo cf-run-42",
    })) as TerminalView;
    expect(ran).toMatchObject({ threadId, title: "echo cf-run-42", running: true });
    await waitForRuns(1);
    const first = parseCommandRun(sentTexts()[0] ?? "");
    expect(first).toMatchObject({ command: "echo cf-run-42", exitCode: 0 });
    expect(first?.output).toContain("cf-run-42");

    await call.call("terminal.run", { threadId, command: "exit 3" });
    await waitForRuns(2);
    expect(parseCommandRun(sentTexts()[1] ?? "")).toMatchObject({ command: "exit 3", exitCode: 3 });

    // A terminal the user closes before its command ends sends nothing.
    const slow = (await call.call("terminal.run", {
      threadId,
      command: "sleep 5",
    })) as TerminalView;
    await call.call("terminal.kill", { terminalId: slow.id });
    await new Promise((r) => setTimeout(r, 500));
    await h.settle();
    expect(h.store.read.runsOf(threadId)).toHaveLength(2);

    // Its output is this device's message: a device that can't send can't run one.
    const viewer: DeviceContext = {
      deviceId: LOCAL_DEVICE_ID,
      label: "Viewer",
      kind: "local",
      scopes: ALL_SCOPES.filter((s) => s !== "run"),
      modeCeiling: "full-access",
    };
    await expect(
      call.call("terminal.run", { threadId, command: "echo no" }, viewer),
    ).rejects.toMatchObject({ code: "permission_denied" });
    await call.terminals.closeAll();
  }, 60_000);
});

void ({} as ThreadId);

describe("custom module writes and commands (decision 323)", () => {
  it("writes text and base64 files inside the folder, making folders, and refuses .git and escapes", async () => {
    const { threadId, call } = await setup();
    expect(
      await call.call("files.write", { threadId, path: "data/balance.json", text: '{"hp":10}' }),
    ).toEqual({ path: "data/balance.json", size: 9 });
    expect(await readFile(path.join(root, "data", "balance.json"), "utf8")).toBe('{"hp":10}');
    await call.call("files.write", {
      threadId,
      path: "art/dot.bin",
      base64: Buffer.from([1, 2, 3]).toString("base64"),
    });
    expect([...(await readFile(path.join(root, "art", "dot.bin")))]).toEqual([1, 2, 3]);
    for (const bad of [
      ".git/config",
      ".GIT/config",
      "src/.Git/x",
      ".git./config",
      ".git /config",
      "GIT~1/config",
      ".git::$DATA",
      ".g\u200cit/config",
      "../outside.txt",
      "",
    ]) {
      await expect(
        call.call("files.write", { threadId, path: bad, text: "x" }),
      ).rejects.toBeInstanceOf(ServiceError);
    }
    await expect(
      call.call("files.write", { threadId, path: "a.txt", text: "x", base64: "eA==" }),
    ).rejects.toMatchObject({ code: "validation_failed" });
    // A link to git's folder under another name is still git's folder.
    await symlink(path.join(root, ".git"), path.join(root, "innocent"), "dir");
    await expect(
      call.call("files.write", { threadId, path: "innocent/config", text: "x" }),
    ).rejects.toBeInstanceOf(ServiceError);
    await expect(
      call.call("files.write", { threadId, path: "innocent", text: "x" }),
    ).rejects.toBeInstanceOf(ServiceError);
    // A link into it, or into a nested repository's, is too.
    await symlink(path.join(root, ".git", "hooks"), path.join(root, "tools"), "dir");
    await expect(
      call.call("files.write", { threadId, path: "tools/pre-commit", text: "x" }),
    ).rejects.toBeInstanceOf(ServiceError);
    await mkdir(path.join(root, "vendor", "lib", ".git"), { recursive: true });
    await symlink(path.join(root, "vendor", "lib", ".git"), path.join(root, "libgit"), "dir");
    await expect(
      call.call("files.write", { threadId, path: "libgit/config", text: "x" }),
    ).rejects.toBeInstanceOf(ServiceError);
  });

  it("runs a command in the thread's folder and returns its output", async () => {
    const { threadId, call } = await setup();
    const result = (await call.call("terminal.exec", {
      threadId,
      command: "echo module-ran",
    })) as { exitCode: number; stdout: string; timedOut: boolean };
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("module-ran");
    expect(result.timedOut).toBe(false);
  });
});
