import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ThreadId } from "@codeforge/contracts";
import { type ReplayFiles, WorkspaceError, type WorkspacePort } from "@codeforge/core";
import { GitError, git } from "./git.ts";
import { isInside, PathError, resolveInside } from "./paths.ts";
import {
  changes,
  commitCheckpoint,
  DEFAULT_LIMITS,
  deleteRefs,
  openRepo,
  projectPath,
  type Repo,
  RestoreBlocked,
  restore,
  type SnapshotLimits,
  snapshot,
  treeOf,
} from "./snapshots.ts";

/** Maps git, path and restore errors onto the stable codes the core records. */
function workspaceError(error: unknown): unknown {
  if (error instanceof RestoreBlocked) {
    return new WorkspaceError("submodule_changes", error.message, error.paths);
  }
  if (error instanceof GitError || error instanceof PathError) {
    return new WorkspaceError(error.code, error.message);
  }
  return error;
}

async function requireRepo(cwd: string): Promise<Repo> {
  const repo = await openRepo(cwd);
  if (!repo) throw new WorkspaceError("not_a_git_repo", "The project is not a git repository.");
  return repo;
}

/**
 * Where new worktrees go: a sibling folder of the project, never inside it (07, S34), or a folder
 * per project in the worktree location the user set (decision 246).
 */
function worktreePathFor(projectRoot: string, branch: string, baseDir: string | null): string {
  const parent = baseDir ?? path.dirname(projectRoot);
  const folder = baseDir ? path.basename(projectRoot) : `${path.basename(projectRoot)}.worktrees`;
  const safe = branch.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "branch";
  return path.join(parent, folder, safe);
}

export function createWorkspacePort(limits: SnapshotLimits = DEFAULT_LIMITS): WorkspacePort {
  const guard = async <T>(fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn();
    } catch (error) {
      throw workspaceError(error);
    }
  };
  return {
    capture: ({ cwd, ref, parentCommit, message }) =>
      guard(async () => {
        const repo = await openRepo(cwd);
        if (!repo) return null;
        const snap = await snapshot(repo, limits);
        const commit = await commitCheckpoint(repo, {
          tree: snap.tree,
          parent: parentCommit,
          ref,
          message: `codeforge checkpoint: ${message}`,
        });
        return {
          commit,
          tree: snap.tree,
          skipped: snap.skipped.map((s) => ({ ...s, path: projectPath(repo, s.path) })),
        };
      }),
    changedSince: (cwd, commit) =>
      guard(async () => {
        const repo = await requireRepo(cwd);
        const [now, then] = await Promise.all([snapshot(repo, limits), treeOf(repo, commit)]);
        return (await changes(repo, then, now.tree)).map((c) => projectPath(repo, c.path));
      }),
    planRestore: (cwd, commit) =>
      guard(async () => {
        const repo = await requireRepo(cwd);
        const [now, target] = await Promise.all([snapshot(repo, limits), treeOf(repo, commit)]);
        const list = await changes(repo, now.tree, target);
        const submodules = list.filter((c) => c.oldMode === "160000" || c.newMode === "160000");
        if (submodules.length > 0) throw new RestoreBlocked(submodules.map((c) => c.path));
        return {
          written: list.filter((c) => c.status !== "D").map((c) => projectPath(repo, c.path)),
          deleted: list.filter((c) => c.status === "D").map((c) => projectPath(repo, c.path)),
        };
      }),
    restore: (cwd, commit) =>
      guard(async () => {
        const repo = await requireRepo(cwd);
        const result = await restore(repo, await treeOf(repo, commit), limits);
        return {
          written: result.written.map((p) => projectPath(repo, p)),
          deleted: result.deleted.map((p) => projectPath(repo, p)),
        };
      }),
    createWorktree: ({ projectRoot, branch, baseRef, baseDir }) =>
      guard(async () => {
        const repo = await requireRepo(projectRoot);
        const target = worktreePathFor(repo.top, branch, baseDir ?? null);
        if (isInside(repo.top, target)) {
          throw new WorkspaceError("worktree_failed", "A worktree cannot go inside the project.");
        }
        if (await stat(target).catch(() => null)) {
          throw new WorkspaceError("worktree_failed", `The folder already exists: ${target}`);
        }
        await git(["check-ref-format", "--branch", branch], { cwd: repo.top, readOnly: true });
        await mkdir(path.dirname(target), { recursive: true });
        // A stale lock from a crashed git would fail the add; prune drops dead entries first.
        await git(["worktree", "prune"], { cwd: repo.top }).catch(() => undefined);
        const args = ["worktree", "add", "-b", branch, target];
        if (baseRef) args.push(baseRef);
        await git(args, { cwd: repo.top, timeoutMs: 120_000 });
        // The project folder may sit below the repository top: the thread works in the same place.
        return path.join(target, repo.prefix);
      }),
    removeWorktree: ({ projectRoot, path: worktree, force }) =>
      guard(async () => {
        const repo = await requireRepo(projectRoot);
        const args = ["worktree", "remove", worktree];
        if (force) args.push("--force");
        await git(args, { cwd: repo.top, timeoutMs: 120_000 });
      }),
    createFolder: ({ parent, name }) =>
      guard(async () => {
        await mkdir(parent, { recursive: true });
        for (let attempt = 1; ; attempt++) {
          const target = path.join(parent, attempt === 1 ? name : `${name}-${attempt}`);
          try {
            await mkdir(target);
            return target;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 50) throw error;
          }
        }
      }),
    removeFolder: ({ parent, path: folder }) =>
      guard(async () => {
        // Only a folder directly inside the parent: never the parent itself or anything outside.
        if (path.dirname(path.resolve(folder)) !== path.resolve(parent)) {
          throw new WorkspaceError("worktree_failed", `Not a folder of this project: ${folder}`);
        }
        await rm(folder, { recursive: true, force: true });
      }),
    deleteCheckpointRefs: (cwd, threadId: ThreadId) =>
      guard(async () => {
        const repo = await openRepo(cwd);
        if (repo) await deleteRefs(repo, `refs/codeforge/checkpoints/${threadId}/`);
      }),
  };
}

/** Writes for the replay provider's `/edit`, confined to the session's folder. */
export const replayFiles: ReplayFiles = {
  async write(cwd, relative, text) {
    const target = await resolveInside(cwd, relative);
    const existed = (await stat(target).catch(() => null)) !== null;
    await mkdir(path.dirname(target), { recursive: true });
    const before = existed ? await readFile(target, "utf8").catch(() => "") : "";
    await writeFile(target, existed ? `${before}${text}` : text);
    return { existed };
  },
};
