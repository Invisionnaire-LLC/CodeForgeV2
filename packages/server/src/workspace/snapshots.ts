import { copyFile, lstat, mkdtemp, open, readdir, rm, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { GitError, git, literal, splitNul } from "./git.ts";

/**
 * Checkpoints without touching the user's branch, index or stash (07): a temporary index seeded
 * from the real one, a tree built from the working directory, a commit object under a hidden ref.
 */

export interface Repo {
  /** Absolute top level of the working tree. */
  top: string;
  /** The project's folder inside the repository, slash-separated with a trailing slash, or "". */
  prefix: string;
  /** Absolute path of the working tree's real index (it may not exist yet). */
  indexPath: string;
}

interface SkippedFile {
  path: string;
  reason: "too-large" | "unreadable" | "nested-repo";
}

export interface Snapshot {
  tree: string;
  skipped: SkippedFile[];
}

export interface SnapshotLimits {
  maxFileBytes: number;
  timeoutMs: number;
}

export const DEFAULT_LIMITS: SnapshotLimits = { maxFileBytes: 10 * 1024 * 1024, timeoutMs: 60_000 };

const AUTHOR = {
  GIT_AUTHOR_NAME: "CodeForge",
  GIT_AUTHOR_EMAIL: "checkpoints@codeforge.invalid",
  GIT_COMMITTER_NAME: "CodeForge",
  GIT_COMMITTER_EMAIL: "checkpoints@codeforge.invalid",
};

export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** The repository a project folder lives in, or null when it is not inside one. */
export async function openRepo(cwd: string): Promise<Repo | null> {
  try {
    const result = await git(
      ["rev-parse", "--show-toplevel", "--show-prefix", "--git-path", "index"],
      {
        cwd,
        readOnly: true,
        timeoutMs: 10_000,
      },
    );
    const [top = "", prefix = "", index = ""] = result.stdout.split(/\r?\n/);
    if (!top) return null;
    const topDir = path.resolve(top);
    return { top: topDir, prefix, indexPath: path.resolve(cwd, index) };
  } catch (error) {
    if (error instanceof GitError && error.code === "not_a_git_repo") return null;
    throw error;
  }
}

/** Pathspec limiting an operation to the project folder. */
const scope = (repo: Repo): string[] => (repo.prefix ? ["--", literal(repo.prefix)] : []);

async function withTempIndex<T>(
  repo: Repo,
  seed: "real" | "empty",
  fn: (env: Record<string, string>) => Promise<T>,
): Promise<T> {
  const dir = await mkdtemp(path.join(tmpdir(), "codeforge-idx-"));
  const index = path.join(dir, "index");
  try {
    // Seeding from the real index reuses its stat data, so unchanged files are not rehashed.
    if (seed === "real") await copyFile(repo.indexPath, index).catch(() => undefined);
    return await fn({ GIT_INDEX_FILE: index });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Builds a tree of the project's working files: tracked, modified and untracked, minus ignored. */
export async function snapshot(
  repo: Repo,
  limits: SnapshotLimits = DEFAULT_LIMITS,
): Promise<Snapshot> {
  return withTempIndex(repo, "real", async (env) => {
    const call = { cwd: repo.top, env, timeoutMs: limits.timeoutMs };
    const listed = await git(
      ["ls-files", "-z", "--modified", "--others", "--exclude-standard", ...scope(repo)],
      call,
    );
    const skipped: SkippedFile[] = [];
    const update: string[] = [];
    for (const file of new Set(splitNul(listed.stdout))) {
      // An untracked nested repository is listed as a folder; its files are its own repo's.
      if (file.endsWith("/")) {
        skipped.push({ path: file.slice(0, -1), reason: "nested-repo" });
        continue;
      }
      const absolute = path.join(repo.top, file);
      const info = await lstat(absolute).catch(() => null);
      if (!info) {
        update.push(file); // deleted: --remove drops it
        continue;
      }
      if (info.isDirectory()) {
        update.push(file); // a submodule: records its checked-out commit
        continue;
      }
      if (info.isFile()) {
        if (info.size > limits.maxFileBytes) {
          skipped.push({ path: file, reason: "too-large" });
          continue;
        }
        const handle = await open(absolute, "r").catch(() => null);
        if (!handle) {
          skipped.push({ path: file, reason: "unreadable" });
          continue;
        }
        await handle.close();
      }
      update.push(file);
    }
    if (update.length > 0) {
      await git(["update-index", "-z", "--add", "--remove", "--stdin"], {
        ...call,
        input: `${update.join("\0")}\0`,
      });
    }
    const tree = (await git(["write-tree"], call)).stdout.trim();
    return { tree, skipped };
  });
}

/** Commits a tree under a hidden ref. The commit's parent is the previous checkpoint. */
export async function commitCheckpoint(
  repo: Repo,
  input: { tree: string; parent: string | null; ref: string; message: string },
): Promise<string> {
  const args = ["commit-tree", "--no-gpg-sign", input.tree, "-m", input.message];
  if (input.parent) args.push("-p", input.parent);
  const commit = (await git(args, { cwd: repo.top, env: AUTHOR })).stdout.trim();
  await git(["update-ref", input.ref, commit], { cwd: repo.top });
  return commit;
}

/** The tree of a checkpoint commit. */
export async function treeOf(repo: Repo, commit: string): Promise<string> {
  return (
    await git(["rev-parse", `${commit}^{tree}`], { cwd: repo.top, readOnly: true })
  ).stdout.trim();
}

export interface TreeChange {
  /** Path relative to the repository top. */
  path: string;
  status: "A" | "M" | "D" | "T";
  oldMode: string;
  newMode: string;
}

/** Changed paths between two trees, limited to the project folder. */
export async function changes(repo: Repo, from: string, to: string): Promise<TreeChange[]> {
  const result = await git(
    ["diff-tree", "-r", "-z", "--raw", "--no-renames", from || EMPTY_TREE, to, ...scope(repo)],
    { cwd: repo.top, readOnly: true },
  );
  const parts = splitNul(result.stdout);
  const list: TreeChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i] ?? "";
    const file = parts[i + 1] ?? "";
    const [oldMode = "", newMode = "", , , status = ""] = meta.replace(/^:/, "").split(" ");
    list.push({ path: file, status: status.charAt(0) as TreeChange["status"], oldMode, newMode });
  }
  return list;
}

export class RestoreBlocked extends Error {
  readonly code: "submodule_changes";
  readonly paths: string[];
  constructor(paths: string[]) {
    super("The rollback would change files inside a submodule.");
    this.name = "RestoreBlocked";
    this.code = "submodule_changes";
    this.paths = paths;
  }
}

/**
 * Restores the project folder to a checkpoint tree: files later runs added are deleted, others are
 * written back through git (filters and line-ending settings apply, content is never rewritten).
 * The user's index is untouched.
 */
export async function restore(
  repo: Repo,
  target: string,
  limits: SnapshotLimits = DEFAULT_LIMITS,
): Promise<{ written: string[]; deleted: string[] }> {
  const current = await snapshot(repo, limits);
  const list = await changes(repo, current.tree, target);
  const submodules = list.filter((c) => c.oldMode === "160000" || c.newMode === "160000");
  if (submodules.length > 0) throw new RestoreBlocked(submodules.map((c) => c.path));

  const written = list.filter((c) => c.status !== "D").map((c) => c.path);
  const deleted = list.filter((c) => c.status === "D").map((c) => c.path);
  for (const file of deleted) {
    await rm(path.join(repo.top, file), { force: true });
    await pruneEmptyParents(repo, path.dirname(path.join(repo.top, file)));
  }
  if (written.length > 0) {
    await withTempIndex(repo, "empty", async (env) => {
      const call = { cwd: repo.top, env, timeoutMs: limits.timeoutMs };
      await git(["read-tree", target], call);
      // A file replaced by a folder (or the reverse) must go before git writes the new kind.
      for (const change of list.filter((c) => c.status === "T")) {
        await rm(path.join(repo.top, change.path), { recursive: true, force: true });
      }
      await git(["checkout-index", "-f", "-z", "--stdin"], {
        ...call,
        input: `${written.join("\0")}\0`,
      });
    });
  }
  return { written, deleted };
}

async function pruneEmptyParents(repo: Repo, dir: string): Promise<void> {
  const stop = path.join(repo.top, repo.prefix);
  let current = dir;
  while (current.length > stop.length && current.startsWith(repo.top)) {
    const entries = await readdir(current).catch(() => null);
    if (!entries || entries.length > 0) return;
    await rmdir(current).catch(() => undefined);
    current = path.dirname(current);
  }
}

/** Removes every hidden ref under a prefix (checkpoints of a deleted thread). Objects stay for git's gc. */
export async function deleteRefs(repo: Repo, refPrefix: string): Promise<number> {
  const listed = await git(["for-each-ref", "--format=%(refname)", refPrefix], {
    cwd: repo.top,
    readOnly: true,
  });
  const refs = listed.stdout.split(/\r?\n/).filter(Boolean);
  if (refs.length === 0) return 0;
  await git(["update-ref", "--stdin"], {
    cwd: repo.top,
    input: refs.map((ref) => `delete ${ref}\n`).join(""),
  });
  return refs.length;
}

/** Strips the project prefix so paths read relative to the project root. */
export function projectPath(repo: Repo, repoPath: string): string {
  return repo.prefix && repoPath.startsWith(repo.prefix)
    ? repoPath.slice(repo.prefix.length)
    : repoPath;
}
