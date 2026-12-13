import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  FileEntry,
  FilesListResult,
  FilesReadResult,
  FilesSearchResult,
  FilesWriteResult,
  SearchMatch,
} from "@codeforge/contracts";
import { git, splitNul } from "../workspace/git.ts";
import { PathError, resolveInside, toWire } from "../workspace/paths.ts";
import { openRepo } from "../workspace/snapshots.ts";

/** Folders listed but not expanded or searched by default (07: "ignoring heavy folders"). */
const HEAVY = new Set([
  ".git",
  "node_modules",
  ".pnpm-store",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "target",
  "coverage",
  ".venv",
  "venv",
  "__pycache__",
  ".gradle",
  ".idea",
  "bin",
  "obj",
]);

const MAX_ENTRIES = 2000;

export async function listDirectory(root: string, dir: string): Promise<FilesListResult> {
  const absolute = await resolveInside(root, dir);
  const dirents = await readdir(absolute, { withFileTypes: true });
  const entries: FileEntry[] = [];
  for (const d of dirents.slice(0, MAX_ENTRIES)) {
    // Git's own folder is never browsed or edited from here.
    if (d.name === ".git") continue;
    const full = path.join(absolute, d.name);
    const kind = d.isSymbolicLink() ? "symlink" : d.isDirectory() ? "dir" : "file";
    const size = kind === "file" ? ((await stat(full).catch(() => null))?.size ?? null) : null;
    entries.push({
      name: d.name,
      path: toWire(root, full),
      kind,
      size,
      ignored: kind === "dir" && HEAVY.has(d.name),
    });
  }
  entries.sort((a, b) =>
    a.kind === b.kind
      ? a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
      : a.kind === "dir"
        ? -1
        : b.kind === "dir"
          ? 1
          : 0,
  );
  return { entries, truncated: dirents.length > MAX_ENTRIES };
}

/** Reads a file, capped; NUL bytes in the first 8 KB mark it binary (07). */
export async function readTextFile(
  root: string,
  file: string,
  maxBytes: number,
): Promise<FilesReadResult> {
  const absolute = await resolveInside(root, file);
  const info = await stat(absolute);
  const wire = toWire(root, absolute);
  const handle = await open(absolute, "r");
  try {
    const length = Math.min(info.size, maxBytes);
    const buffer = Buffer.alloc(length);
    await handle.read(buffer, 0, length, 0);
    if (buffer.subarray(0, 8192).includes(0)) {
      return { kind: "binary", path: wire, size: info.size };
    }
    return {
      kind: "text",
      path: wire,
      text: buffer.toString("utf8"),
      size: info.size,
      truncated: info.size > maxBytes,
    };
  } finally {
    await handle.close();
  }
}

/**
 * Whether a path part names git's folder as the file system would read it: any letter case; on
 * Windows also with trailing dots or spaces, as its short name (`GIT~1`), or with a stream after a
 * colon; on macOS also with the invisible characters it drops from names (as git's own check).
 */
const isGitPart = (part: string) => {
  const name = part
    .normalize("NFC")
    .replace(/[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g, "")
    .split(":")[0]
    ?.replace(/[. ]+$/, "")
    .toLowerCase();
  return name === ".git" || /^git~\d+$/.test(name ?? "");
};

/**
 * Whether `absolute`, or a folder above it up to `root`, is the folder's `.git` itself, by what
 * the file system says it is (device and inode), however it was spelled or linked to.
 */
async function reachesGit(root: string, absolute: string): Promise<boolean> {
  const gitDir = await stat(path.join(root, ".git")).catch(() => null);
  if (!gitDir) return false;
  const same = async (at: string) => {
    const found = await stat(at).catch(() => null);
    return found !== null && found.dev === gitDir.dev && found.ino === gitDir.ino;
  };
  for (let at = absolute; at.length > root.length; at = path.dirname(at)) {
    if (await same(at)) return true;
    if (path.dirname(at) === at) break;
  }
  return false;
}

/**
 * Writes a file for a custom module (decision 323): inside the folder by the same check as
 * reading, never in `.git`, its folders made as needed, written whole or not at all.
 */
export async function writeFileInside(
  root: string,
  file: string,
  bytes: Buffer,
): Promise<FilesWriteResult> {
  const refuse = () => new PathError("path_outside_project", "Modules do not write there.");
  const absolute = await resolveInside(root, file);
  const wire = toWire(root, absolute);
  if (wire === "" || wire.split("/").some(isGitPart)) throw refuse();
  if (await reachesGit(root, absolute)) throw refuse();
  await mkdir(path.dirname(absolute), { recursive: true });
  // Check the whole path again now that its folders exist: none may be a link out, or git's.
  await resolveInside(root, file);
  if (await reachesGit(root, absolute)) throw refuse();
  const temp = path.join(
    path.dirname(absolute),
    `.${path.basename(absolute)}.${randomBytes(6).toString("hex")}.tmp`,
  );
  await writeFile(temp, bytes);
  await rename(temp, absolute);
  return { path: wire, size: bytes.length };
}

/** Every searchable file: git's view (respects .gitignore) when in a repo, else a bounded walk. */
async function candidateFiles(root: string, limit: number): Promise<string[]> {
  const repo = await openRepo(root).catch(() => null);
  if (repo) {
    const listed = await git(
      ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate"],
      { cwd: root, readOnly: true, maxOutputBytes: 32 * 1024 * 1024 },
    );
    return splitNul(listed.stdout);
  }
  const found: string[] = [];
  const walk = async (dir: string): Promise<void> => {
    if (found.length >= limit) return;
    const dirents = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const d of dirents) {
      if (found.length >= limit) return;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        if (!HEAVY.has(d.name)) await walk(full);
      } else if (d.isFile()) {
        found.push(toWire(root, full));
      }
    }
  };
  await walk(root);
  return found;
}

/** Name search: substring of the path, ranked with name matches first. */
export async function searchNames(
  root: string,
  query: string,
  limit: number,
): Promise<FilesSearchResult> {
  const needle = query.toLowerCase();
  const files = await candidateFiles(root, 50_000);
  const hits = files.filter((f) => f.toLowerCase().includes(needle));
  const rank = (f: string) => (path.posix.basename(f).toLowerCase().includes(needle) ? 0 : 1);
  hits.sort((a, b) => rank(a) - rank(b) || a.length - b.length || a.localeCompare(b));
  return {
    matches: hits.slice(0, limit).map((p) => ({ path: p })),
    truncated: hits.length > limit,
  };
}

let ripgrep: boolean | null = null;

/** Content search with ripgrep when present, else a built-in scan of text files (07). */
export async function searchContent(
  root: string,
  query: string,
  limit: number,
): Promise<FilesSearchResult> {
  if (ripgrep !== false) {
    const result = await searchWithRipgrep(root, query, limit).catch(() => null);
    if (result) {
      ripgrep = true;
      return result;
    }
    ripgrep = false;
  }
  const matches: SearchMatch[] = [];
  const needle = query.toLowerCase();
  for (const file of await candidateFiles(root, 20_000)) {
    if (matches.length > limit) break;
    const absolute = path.join(root, file);
    const info = await stat(absolute).catch(() => null);
    if (!info?.isFile() || info.size > 1_000_000) continue;
    const read = await readTextFile(root, file, 1_000_000).catch(() => null);
    if (read?.kind !== "text") continue;
    read.text.split(/\r?\n/).forEach((line, index) => {
      const at = line.toLowerCase().indexOf(needle);
      if (at >= 0 && matches.length <= limit) {
        matches.push({ path: file, line: index + 1, column: at + 1, text: line.slice(0, 300) });
      }
    });
  }
  return { matches: matches.slice(0, limit), truncated: matches.length > limit };
}

function searchWithRipgrep(root: string, query: string, limit: number): Promise<FilesSearchResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      "rg",
      [
        "--json",
        "--fixed-strings",
        "--ignore-case",
        "--max-count",
        "20",
        "--max-filesize",
        "1M",
        "--",
        query,
        ".",
      ],
      { cwd: root, windowsHide: true },
    );
    const matches: SearchMatch[] = [];
    let buffer = "";
    let truncated = false;
    const timer = setTimeout(() => child.kill(), 15_000);
    child.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let newline = buffer.indexOf("\n");
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (matches.length >= limit) {
          truncated = true;
          child.kill();
          return;
        }
        try {
          const event = JSON.parse(line) as {
            type: string;
            data?: {
              path?: { text?: string };
              line_number?: number;
              lines?: { text?: string };
              submatches?: { start: number }[];
            };
          };
          if (event.type !== "match" || !event.data?.path?.text) continue;
          matches.push({
            path: event.data.path.text.replace(/^\.[\\/]/, "").replaceAll("\\", "/"),
            line: event.data.line_number ?? 1,
            column: (event.data.submatches?.[0]?.start ?? 0) + 1,
            text: (event.data.lines?.text ?? "").replace(/\r?\n$/, "").slice(0, 300),
          });
        } catch {
          // A partial line at a chunk boundary is completed by the next chunk.
        }
      }
    });
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      // 1 means "no matches"; a kill after enough matches is fine too.
      if (code === 0 || code === 1 || truncated || code === null) resolve({ matches, truncated });
      else reject(new Error(`rg exited ${code}`));
    });
  });
}
