import { git, literal, splitNul } from "./git.ts";
import { changes, EMPTY_TREE, projectPath, type Repo } from "./snapshots.ts";

export interface DiffFile {
  /** Relative to the project root, slash-separated. */
  path: string;
  change: "added" | "modified" | "deleted" | "type-changed";
  additions: number;
  deletions: number;
  binary: boolean;
}

export interface FilePatch {
  path: string;
  binary: boolean;
  /** Unified diff text, or null when binary or too large. */
  patch: string | null;
  tooLarge: boolean;
  /** Blob sizes in bytes (null when the side does not exist). */
  oldSize: number | null;
  newSize: number | null;
}

const CHANGE: Record<string, DiffFile["change"]> = {
  A: "added",
  M: "modified",
  D: "deleted",
  T: "type-changed",
};

/** The file list between two trees, with line counts; binary files carry no counts (07). */
export async function diffFiles(repo: Repo, from: string, to: string): Promise<DiffFile[]> {
  const [list, numstat] = await Promise.all([
    changes(repo, from, to),
    git(
      [
        "diff-tree",
        "-r",
        "-z",
        "--numstat",
        "--no-renames",
        from || EMPTY_TREE,
        to,
        ...(repo.prefix ? ["--", literal(repo.prefix)] : []),
      ],
      { cwd: repo.top, readOnly: true },
    ),
  ]);
  const counts = new Map<string, { a: number; d: number; binary: boolean }>();
  for (const entry of splitNul(numstat.stdout)) {
    const [a = "", d = "", ...rest] = entry.split("\t");
    const file = rest.join("\t");
    counts.set(file, {
      a: a === "-" ? 0 : Number(a),
      d: d === "-" ? 0 : Number(d),
      binary: a === "-",
    });
  }
  return list
    .filter((c) => c.oldMode !== "160000" && c.newMode !== "160000")
    .map((c) => {
      const n = counts.get(c.path);
      return {
        path: projectPath(repo, c.path),
        change: CHANGE[c.status] ?? "modified",
        additions: n?.a ?? 0,
        deletions: n?.d ?? 0,
        binary: n?.binary ?? false,
      };
    })
    .sort((x, y) => x.path.localeCompare(y.path));
}

async function blobSize(repo: Repo, tree: string, repoPath: string): Promise<number | null> {
  try {
    const result = await git(["cat-file", "-s", `${tree}:${repoPath}`], {
      cwd: repo.top,
      readOnly: true,
    });
    return Number(result.stdout.trim());
  } catch {
    return null;
  }
}

/** One file's unified diff, capped: past the cap (or for binary files) only metadata. */
export async function diffFile(
  repo: Repo,
  from: string,
  to: string,
  file: string,
  maxBytes = 512 * 1024,
): Promise<FilePatch> {
  const repoPath = `${repo.prefix}${file}`;
  const [oldSize, newSize] = await Promise.all([
    blobSize(repo, from, repoPath),
    blobSize(repo, to, repoPath),
  ]);
  const base = { path: file, oldSize, newSize };
  if (Math.max(oldSize ?? 0, newSize ?? 0) > maxBytes * 4) {
    return { ...base, binary: false, patch: null, tooLarge: true };
  }
  const result = await git(
    [
      "diff-tree",
      "-p",
      "--no-color",
      "--no-renames",
      "--no-ext-diff",
      from || EMPTY_TREE,
      to,
      "--",
      literal(repoPath),
    ],
    { cwd: repo.top, readOnly: true, maxOutputBytes: maxBytes },
  );
  const text = result.stdout;
  if (/^Binary files .* differ$/m.test(text)) {
    return { ...base, binary: true, patch: null, tooLarge: false };
  }
  if (result.truncated) return { ...base, binary: false, patch: null, tooLarge: true };
  // Drop git's header lines; the client shows the path itself.
  const start = text.indexOf("\n@@");
  return {
    ...base,
    binary: false,
    patch: start >= 0 ? text.slice(start + 1) : "",
    tooLarge: false,
  };
}
