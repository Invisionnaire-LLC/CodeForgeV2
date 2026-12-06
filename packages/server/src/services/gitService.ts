import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type {
  CheckpointPreview,
  DiffTarget,
  FilePatch,
  GitCommitResult,
  GitDiffResult,
  GitHooks,
  GitPushResult,
  GitStatus,
  PullRequest,
  PullRequestStatus,
  RunId,
  SuggestedCommitMessage,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";
import {
  type CheckpointRecord,
  cleanCommitMessage,
  commitPrompt,
  type Engine,
  type InstanceLookup,
  type ProviderAdapter,
  rollbackTarget,
  threadDirectory,
  type WorkspacePort,
} from "@codeforge/core";
import type { IdGenerator, Logger } from "@codeforge/shared";
import type { Store } from "../db/store.ts";
import { diffFile, diffFiles } from "../workspace/diffs.ts";
import { GitError, git, splitNul } from "../workspace/git.ts";
import { openRepo, type Repo, snapshot } from "../workspace/snapshots.ts";
import { runCli } from "./cli.ts";
import { ServiceError } from "./errors.ts";

export interface GitServiceDeps {
  store: Store;
  engine: Engine;
  ids: IdGenerator;
  instances: InstanceLookup;
  workspace: WorkspacePort;
  /** An empty folder used as `core.hooksPath` to run git with hooks off. */
  noHooksDir: string;
  now(): number;
  /** How to run `gh` (tests run a stand-in script). */
  gh?: { file: string; prefix: string[] };
  /** The thread's provider, for a generated commit message (05 rule 20). */
  adapterFor?: (instanceId: ThreadView["instanceId"]) => ProviderAdapter | null;
  /** The "commit message generation" setting (14); on when absent. */
  commitMessageGeneration?: () => boolean;
  logger?: Logger;
}

export interface ThreadPlace {
  thread: ThreadView;
  cwd: string;
}

export function placeOf(store: Store, threadId: ThreadId): ThreadPlace {
  const thread = store.read.thread(threadId);
  const project = thread ? store.read.project(thread.projectId) : null;
  if (!thread || !project) throw new ServiceError("not_found", "No such thread.");
  if (thread.worktree && thread.worktree.state !== "ready") {
    throw new ServiceError("worktree_failed", "The thread's worktree is not ready.");
  }
  return { thread, cwd: threadDirectory(thread, project.rootPath) };
}

const asService = (error: unknown): never => {
  if (error instanceof ServiceError) throw error;
  if (error instanceof GitError) throw new ServiceError(error.code, error.message);
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === "string" && /^[a-z_]+$/.test(code)) {
    throw new ServiceError(code as never, error instanceof Error ? error.message : String(error));
  }
  throw error;
};

async function requireRepo(cwd: string): Promise<Repo> {
  const repo = await openRepo(cwd);
  if (!repo) throw new ServiceError("not_a_git_repo", "This folder is not a git repository.");
  return repo;
}

/** Collapses identical concurrent calls (a reconnect burst asking for the same status, 07). */
function coalesce<T>(): (key: string, fn: () => Promise<T>) => Promise<T> {
  const inflight = new Map<string, Promise<T>>();
  return (key, fn) => {
    const existing = inflight.get(key);
    if (existing) return existing;
    const promise = fn().finally(() => inflight.delete(key));
    inflight.set(key, promise);
    return promise;
  };
}

export function createGitService(deps: GitServiceDeps) {
  const { store } = deps;
  const statusOnce = coalesce<GitStatus>();
  const ghCommand = deps.gh ?? { file: "gh", prefix: [] };
  const gh = (args: string[], options: Parameters<typeof runCli>[2]) =>
    runCli(ghCommand.file, [...ghCommand.prefix, ...args], options);

  const notice = (
    threadId: ThreadId,
    level: "info" | "warning" | "error",
    code: string,
    textKey: string,
    params: Record<string, string | number> = {},
    action?: "review-hooks" | "sign-in-gh",
  ) => {
    deps.engine.submit(deps.ids.next("command"), {
      type: "thread.notice",
      payload: { threadId, level, code, textKey, params, ...(action ? { action } : {}) },
    });
  };

  async function status(threadId: ThreadId): Promise<GitStatus> {
    const { cwd } = placeOf(store, threadId);
    return statusOnce(cwd, async () => {
      const repo = await openRepo(cwd);
      const empty: GitStatus = {
        repo: false,
        branch: null,
        upstream: null,
        ahead: 0,
        behind: 0,
        staged: 0,
        unstaged: 0,
        untracked: 0,
        detached: false,
        busy: null,
        remote: null,
      };
      if (!repo) return empty;
      const out = await git(["status", "--porcelain=v2", "--branch", "-z", "--", "."], {
        cwd,
        readOnly: true,
        timeoutMs: 15_000,
      });
      const result: GitStatus = { ...empty, repo: true };
      const parts = splitNul(out.stdout);
      for (let i = 0; i < parts.length; i += 1) {
        const line = parts[i] ?? "";
        if (line.startsWith("# branch.head ")) {
          const head = line.slice(14);
          result.detached = head === "(detached)";
          result.branch = result.detached ? null : head;
        } else if (line.startsWith("# branch.upstream ")) {
          result.upstream = line.slice(18);
        } else if (line.startsWith("# branch.ab ")) {
          const [a = "+0", b = "-0"] = line.slice(12).split(" ");
          result.ahead = Number(a.slice(1));
          result.behind = Number(b.slice(1));
        } else if (line.startsWith("1 ") || line.startsWith("2 ") || line.startsWith("u ")) {
          const xy = line.slice(2, 4);
          if (xy[0] !== ".") result.staged += 1;
          if (xy[1] !== ".") result.unstaged += 1;
          if (line.startsWith("2 ")) i += 1; // a rename carries its old path next
        } else if (line.startsWith("? ")) {
          result.untracked += 1;
        }
      }
      const gitPath = async (name: string) =>
        (await git(["rev-parse", "--git-path", name], { cwd, readOnly: true })).stdout.trim();
      const exists = async (name: string) =>
        (await stat(path.resolve(cwd, await gitPath(name))).catch(() => null)) !== null;
      result.busy = (await exists("MERGE_HEAD"))
        ? "merge"
        : (await exists("rebase-merge")) || (await exists("rebase-apply"))
          ? "rebase"
          : null;
      const remote = await git(["remote", "get-url", "origin"], { cwd, readOnly: true }).catch(
        () => null,
      );
      result.remote = remote?.stdout.trim() || null;
      return result;
    });
  }

  /** The two trees a diff compares, or why there are none yet. */
  async function treesFor(
    threadId: ThreadId,
    target: DiffTarget,
  ): Promise<
    { state: "ready"; repo: Repo; from: string; to: string } | { state: "pending" | "unavailable" }
  > {
    const { cwd } = placeOf(store, threadId);
    const read = store.read;
    const repo = await openRepo(cwd);
    if (!repo) return { state: "unavailable" };
    const captured = (c: CheckpointRecord | null) => (c?.status === "captured" ? c.tree : null);
    if (target.kind === "run") {
      const checkpoint = read.checkpointOfRun(target.runId as RunId);
      if (checkpoint?.status === "pending") return { state: "pending" };
      const to = captured(checkpoint);
      const from = checkpoint?.parentId ? captured(read.checkpoint(checkpoint.parentId)) : null;
      return to && from ? { state: "ready", repo, from, to } : { state: "unavailable" };
    }
    const head = read.headCheckpoint(threadId);
    if (target.kind === "thread") {
      if (read.pendingCheckpointCount(threadId) > 0) return { state: "pending" };
      const from = captured(read.baselineCheckpoint(threadId));
      const to = captured(head);
      return from && to ? { state: "ready", repo, from, to } : { state: "unavailable" };
    }
    const from = captured(head);
    if (!from) return { state: "unavailable" };
    return { state: "ready", repo, from, to: (await snapshot(repo)).tree };
  }

  async function diff(threadId: ThreadId, target: DiffTarget): Promise<GitDiffResult> {
    try {
      const trees = await treesFor(threadId, target);
      if (trees.state !== "ready") return { state: trees.state, files: [] };
      return { state: "ready", files: await diffFiles(trees.repo, trees.from, trees.to) };
    } catch (error) {
      return asService(error);
    }
  }

  async function patch(threadId: ThreadId, target: DiffTarget, file: string): Promise<FilePatch> {
    if (file.includes("\0") || file.split("/").includes("..") || path.isAbsolute(file)) {
      throw new ServiceError("path_outside_project", "That path is outside the project.");
    }
    try {
      const trees = await treesFor(threadId, target);
      if (trees.state !== "ready") {
        throw new ServiceError("checkpoint_missing", "There is no diff for that yet.");
      }
      return await diffFile(trees.repo, trees.from, trees.to, file);
    } catch (error) {
      return asService(error);
    }
  }

  /** What a rollback or a restore would do, so the confirmation can list it (S33). */
  async function preview(
    params:
      | { threadId: ThreadId; targetRunId: RunId; position: "before" | "after" }
      | { threadId: ThreadId; checkpointId: CheckpointRecord["id"] },
  ): Promise<CheckpointPreview> {
    const { thread, cwd } = placeOf(store, params.threadId);
    const read = store.read;
    let checkpoint: CheckpointRecord | null;
    let runsHidden = 0;
    let blocked: CheckpointPreview["blocked"] = null;
    if ("targetRunId" in params) {
      const run = read.run(params.targetRunId);
      if (!run || run.threadId !== thread.id) throw new ServiceError("not_found", "No such run.");
      const target = rollbackTarget(read, thread, run, params.position);
      checkpoint = target.checkpoint;
      runsHidden = target.runIds.length;
      if (deps.instances.get(thread.instanceId)?.rollback !== "conversation") {
        blocked = {
          code: "capability_unsupported",
          message: "This provider cannot roll back its conversation.",
        };
      }
    } else {
      checkpoint = read.checkpoint(params.checkpointId);
    }
    if (!blocked && (read.activeRun(thread.id) || read.nextQueuedRun(thread.id))) {
      blocked = { code: "thread_busy", message: "Wait for the current and queued runs." };
    }
    if (!blocked && read.pendingCheckpointCount(thread.id) > 0) {
      blocked = { code: "checkpoint_pending", message: "A checkpoint is still being saved." };
    }
    if (!checkpoint?.commit || checkpoint.status !== "captured") {
      return {
        checkpointId: checkpoint?.id ?? null,
        runsHidden,
        written: [],
        deleted: [],
        dirty: [],
        blocked: blocked ?? {
          code: checkpoint?.status === "pending" ? "checkpoint_pending" : "checkpoint_missing",
          message: "There is no saved checkpoint for that point.",
        },
      };
    }
    const head = read.headCheckpoint(thread.id);
    try {
      const [plan, dirty] = await Promise.all([
        deps.workspace.planRestore(cwd, checkpoint.commit),
        head?.commit ? deps.workspace.changedSince(cwd, head.commit) : Promise.resolve([]),
      ]);
      return {
        checkpointId: checkpoint.id,
        runsHidden,
        written: plan.written,
        deleted: plan.deleted,
        dirty,
        blocked,
      };
    } catch (error) {
      const code = (error as { code?: string }).code ?? "git_failed";
      return {
        checkpointId: checkpoint.id,
        runsHidden,
        written: [],
        deleted: [],
        dirty: [],
        blocked: { code, message: error instanceof Error ? error.message : String(error) },
      };
    }
  }

  /** The repository's active hooks (not `.sample`), their digest and whether it is approved. */
  async function hooks(threadId: ThreadId): Promise<GitHooks & { repoKey: string }> {
    const { thread, cwd } = placeOf(store, threadId);
    await requireRepo(cwd);
    const dir = path.resolve(
      cwd,
      (await git(["rev-parse", "--git-path", "hooks"], { cwd, readOnly: true })).stdout.trim(),
    );
    const common = path.resolve(
      cwd,
      (await git(["rev-parse", "--git-common-dir"], { cwd, readOnly: true })).stdout.trim(),
    );
    const realCommon = await realpath(common).catch(() => common);
    const repoKey = process.platform === "win32" ? realCommon.toLowerCase() : realCommon;
    const files: { name: string; content: string }[] = [];
    for (const entry of (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (!entry.isFile() || entry.name.endsWith(".sample")) continue;
      const content = await readFile(path.join(dir, entry.name), "utf8").catch(() => "");
      files.push({ name: entry.name, content: content.slice(0, 200_000) });
    }
    const hash = createHash("sha256");
    for (const f of files) hash.update(`${f.name}\0${f.content}\0`);
    const digest = hash.digest("hex");
    const approved = files.length === 0 || store.hookApproved(repoKey, digest);
    // Hooks run as the user, outside the agent's permission mode: only full access runs them
    // unapproved (07, S39).
    const willSkip = files.length > 0 && !approved && thread.runtimeMode !== "full-access";
    return { hooks: files, digest, approved, willSkip, repoKey };
  }

  async function approveHooks(threadId: ThreadId, digest: string): Promise<GitHooks> {
    const current = await hooks(threadId);
    // The approval is for exact contents: a digest the user never saw is refused.
    if (current.digest !== digest) {
      throw new ServiceError("stale_order", "The hooks changed; review them again.");
    }
    store.approveHooks(current.repoKey, digest, deps.now());
    const { repoKey: _k, ...view } = current;
    return { ...view, approved: true, willSkip: false };
  }

  /** `-c core.hooksPath=<empty>` when hooks must not run; rechecked just before running. */
  async function hookArgs(threadId: ThreadId): Promise<{ args: string[]; skipped: boolean }> {
    const h = await hooks(threadId);
    if (!h.willSkip) return { args: [], skipped: false };
    await mkdir(deps.noHooksDir, { recursive: true });
    return { args: ["-c", `core.hooksPath=${deps.noHooksDir}`], skipped: true };
  }

  async function generatedMessage(cwd: string): Promise<string> {
    const names = await git(["diff", "--cached", "--name-only", "-z"], { cwd, readOnly: true });
    return messageForFiles(splitNul(names.stdout));
  }

  /** The changed files, tracked or not, as a commit would take them. */
  async function changedFiles(cwd: string): Promise<string[]> {
    const out = await git(["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
      cwd,
      readOnly: true,
    });
    const entries = splitNul(out.stdout);
    const files: string[] = [];
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i] ?? "";
      files.push(entry.slice(3));
      // A rename lists its old path next; skip it.
      if (entry[0] === "R" || entry[0] === "C") i += 1;
    }
    return files.filter((f) => f.length > 0);
  }

  /**
   * A commit message for the thread's current changes: written by the thread's provider when the
   * setting allows and it can make one-shot calls; otherwise the list of files (05 rule 20).
   */
  async function suggestCommitMessage(threadId: ThreadId): Promise<SuggestedCommitMessage> {
    const { thread, cwd } = placeOf(store, threadId);
    await requireRepo(cwd);
    const files = await changedFiles(cwd);
    if (files.length === 0)
      throw new ServiceError("validation_failed", "There is nothing to commit.");
    const fallback = { message: messageForFiles(files), generated: false };
    const adapter = deps.adapterFor?.(thread.instanceId);
    if (deps.commitMessageGeneration?.() === false || !adapter?.sideCall) return fallback;
    const diff = await git(["diff", "HEAD", "--no-color", "--no-ext-diff", "--stat", "--patch"], {
      cwd,
      readOnly: true,
      maxOutputBytes: 64 * 1024,
    }).then(
      (r) => r.stdout.slice(0, 12_000),
      () => "",
    );
    try {
      const reply = await adapter.sideCall({
        cwd,
        prompt: commitPrompt(files, diff),
        timeoutMs: 90_000,
      });
      const message = cleanCommitMessage(reply);
      return message ? { message, generated: true } : fallback;
    } catch (error) {
      deps.logger?.warn("commit message generation failed", { threadId, error });
      return fallback;
    }
  }

  function messageForFiles(files: readonly string[]): string {
    const shown = files.slice(0, 8).map((f) => `- ${f}`);
    const subject = files.length === 1 ? `Update ${files[0]}` : `Update ${files.length} files`;
    return [
      subject,
      "",
      ...shown,
      ...(files.length > 8 ? [`- and ${files.length - 8} more`] : []),
    ].join("\n");
  }

  async function commit(threadId: ThreadId, message?: string): Promise<GitCommitResult> {
    const { cwd } = placeOf(store, threadId);
    try {
      await requireRepo(cwd);
      await git(["add", "-A", "--", "."], { cwd });
      const staged = await git(["diff", "--cached", "--quiet"], { cwd, okCodes: [0, 1] });
      if (staged.code === 0)
        throw new ServiceError("validation_failed", "There is nothing to commit.");
      const text = message ?? (await generatedMessage(cwd));
      const guard = await hookArgs(threadId);
      await git([...guard.args, "commit", "-q", "-F", "-"], {
        cwd,
        input: text,
        timeoutMs: 120_000,
      });
      const hash = (await git(["rev-parse", "HEAD"], { cwd, readOnly: true })).stdout.trim();
      notice(threadId, "info", "committed", "notice.committed", {
        commit: hash.slice(0, 8),
        subject: text.split("\n")[0] ?? "",
      });
      if (guard.skipped) {
        notice(threadId, "warning", "hooks_skipped", "notice.hooksSkipped", {}, "review-hooks");
      }
      return { commit: hash, message: text, hooksSkipped: guard.skipped };
    } catch (error) {
      if (!(error instanceof ServiceError && error.code === "validation_failed")) {
        notice(threadId, "error", "git_failed", "notice.commitFailed", {
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return asService(error);
    }
  }

  async function push(threadId: ThreadId): Promise<GitPushResult> {
    const { cwd } = placeOf(store, threadId);
    const s = await status(threadId);
    if (!s.repo) throw new ServiceError("not_a_git_repo", "This folder is not a git repository.");
    if (!s.branch) throw new ServiceError("git_failed", "Check out a branch before pushing.");
    if (!s.remote)
      throw new ServiceError("git_failed", "This repository has no remote named origin.");
    const guard = await hookArgs(threadId);
    const args = [...guard.args, "push", ...(s.upstream ? [] : ["-u", "origin", "HEAD"])];
    try {
      await git(args, { cwd, timeoutMs: 180_000 });
    } catch (error) {
      const stderr = error instanceof GitError ? error.stderr : "";
      const code = /authentication|could not read username|permission denied|403/i.test(stderr)
        ? "auth_required"
        : /rejected|non-fast-forward|fetch first/i.test(stderr)
          ? "push_rejected"
          : "git_failed";
      notice(
        threadId,
        "error",
        code,
        code === "push_rejected" ? "notice.pushRejected" : "notice.pushFailed",
        { error: error instanceof Error ? error.message : String(error) },
        code === "auth_required" ? "sign-in-gh" : undefined,
      );
      throw new ServiceError(code, error instanceof Error ? error.message : String(error));
    }
    notice(threadId, "info", "pushed", "notice.pushed", { branch: s.branch });
    if (guard.skipped) {
      notice(threadId, "warning", "hooks_skipped", "notice.hooksSkipped", {}, "review-hooks");
    }
    return { remote: "origin", branch: s.branch };
  }

  /** `gh` availability and sign-in, checked passively. */
  async function host(cwd: string): Promise<PullRequestStatus["host"]> {
    const version = await gh(["--version"], { cwd, timeoutMs: 10_000 });
    if (version.missing) return "gh_missing";
    const auth = await gh(["auth", "status"], { cwd, timeoutMs: 15_000 });
    return auth.code === 0 ? "ok" : "auth_required";
  }

  const parsePr = (json: string): PullRequest | null => {
    try {
      const pr = JSON.parse(json) as {
        url: string;
        number: number;
        state: string;
        statusCheckRollup?: { conclusion?: string; status?: string; state?: string }[];
      };
      const checks = { passed: 0, failed: 0, pending: 0 };
      for (const c of pr.statusCheckRollup ?? []) {
        const outcome = (c.conclusion || c.state || c.status || "").toUpperCase();
        if (["SUCCESS", "NEUTRAL", "SKIPPED"].includes(outcome)) checks.passed += 1;
        else if (
          ["FAILURE", "ERROR", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED"].includes(outcome)
        )
          checks.failed += 1;
        else checks.pending += 1;
      }
      return { url: pr.url, number: pr.number, state: pr.state, checks };
    } catch {
      return null;
    }
  };

  async function pullRequestStatus(threadId: ThreadId): Promise<PullRequestStatus> {
    const { cwd } = placeOf(store, threadId);
    const s = await status(threadId);
    if (!s.remote) return { host: "no_remote", pr: null };
    const state = await host(cwd);
    if (state !== "ok") return { host: state, pr: null };
    const view = await gh(["pr", "view", "--json", "url,number,state,statusCheckRollup"], {
      cwd,
      timeoutMs: 30_000,
    });
    return { host: "ok", pr: view.code === 0 ? parsePr(view.stdout) : null };
  }

  async function createPullRequest(params: {
    threadId: ThreadId;
    title?: string | undefined;
    body?: string | undefined;
    baseBranch?: string | undefined;
    draft: boolean;
  }): Promise<PullRequest> {
    const { threadId } = params;
    const { cwd } = placeOf(store, threadId);
    const state = await host(cwd);
    if (state !== "ok") {
      notice(threadId, "error", "auth_required", "notice.ghSignIn", {}, "sign-in-gh");
      throw new ServiceError(
        state === "gh_missing" ? "provider_not_installed" : "auth_required",
        state === "gh_missing"
          ? "The GitHub CLI (gh) is not installed."
          : "Sign in to GitHub with `gh auth login` first.",
      );
    }
    const title =
      params.title ??
      (await git(["log", "-1", "--format=%s"], { cwd, readOnly: true })).stdout.trim();
    const body = params.body ?? "Opened from CodeForge.";
    const args = ["pr", "create", "--title", title, "--body", body];
    if (params.baseBranch) args.push("--base", params.baseBranch);
    if (params.draft) args.push("--draft");
    const created = await gh(args, { cwd, timeoutMs: 120_000 });
    if (created.code !== 0) {
      notice(threadId, "error", "git_failed", "notice.prFailed", { error: created.stderr });
      throw new ServiceError("git_failed", created.stderr || "The pull request was not created.");
    }
    const view = await gh(["pr", "view", "--json", "url,number,state,statusCheckRollup"], {
      cwd,
      timeoutMs: 30_000,
    });
    const pr = parsePr(view.stdout) ?? {
      url: created.stdout.trim().split(/\s+/).at(-1) ?? "",
      number: 0,
      state: "OPEN",
      checks: { passed: 0, failed: 0, pending: 0 },
    };
    notice(threadId, "info", "pr_created", "notice.prCreated", { url: pr.url, number: pr.number });
    return pr;
  }

  return {
    status,
    diff,
    patch,
    preview,
    hooks: async (threadId: ThreadId): Promise<GitHooks> => {
      const { repoKey: _k, ...view } = await hooks(threadId);
      return view;
    },
    approveHooks,
    commit,
    suggestCommitMessage,
    push,
    pullRequestStatus,
    createPullRequest,
  };
}
