import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diffFile, diffFiles } from "./diffs.ts";
import { git } from "./git.ts";
import { PathError, resolveInside } from "./paths.ts";
import {
  commitCheckpoint,
  deleteRefs,
  openRepo,
  type Repo,
  RestoreBlocked,
  restore,
  snapshot,
} from "./snapshots.ts";

// Real git repositories: allow for a busy machine running the whole suite.
vi.setConfig({ testTimeout: 30_000 });

let dir: string;

const sh = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true });

async function initRepo(root: string, commit = true): Promise<void> {
  await mkdir(root, { recursive: true });
  sh(root, "init", "-q", "-b", "main");
  sh(root, "config", "user.email", "test@example.invalid");
  sh(root, "config", "user.name", "Test");
  sh(root, "config", "core.autocrlf", "false");
  if (commit) {
    await writeFile(path.join(root, "readme.md"), "hello\n");
    await writeFile(path.join(root, ".gitignore"), "ignored/\n*.log\n");
    sh(root, "add", "-A");
    sh(root, "commit", "-q", "-m", "init");
  }
}

const read = (file: string) => readFile(path.join(dir, file), "utf8");
const write = async (file: string, text: string) => {
  await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
  await writeFile(path.join(dir, file), text);
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-snap-"));
  await initRepo(dir);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function repo(): Promise<Repo> {
  const r = await openRepo(dir);
  if (!r) throw new Error("not a repo");
  return r;
}

describe("snapshots", () => {
  it("captures tracked, modified and untracked files without touching the user's index", async () => {
    const r = await repo();
    await write("readme.md", "changed\n");
    await write("src/new.ts", "export {};\n");
    await write("ignored/cache.bin", "x");
    await write("debug.log", "x");
    sh(dir, "add", "readme.md"); // the user staged something
    const statusBefore = sh(dir, "status", "--porcelain");
    const snap = await snapshot(r);
    expect(sh(dir, "status", "--porcelain")).toBe(statusBefore);
    const files = sh(dir, "ls-tree", "-r", "--name-only", snap.tree).split("\n").filter(Boolean);
    expect(files.sort()).toEqual([".gitignore", "readme.md", "src/new.ts"]);
    expect(sh(dir, "stash", "list")).toBe("");
  });

  it("restores the folder to a checkpoint: added files go, changed and deleted files come back", async () => {
    const r = await repo();
    await write("keep.txt", "v1\n");
    const before = await snapshot(r);
    const ref = "refs/codeforge/checkpoints/thr_test/baseline";
    await commitCheckpoint(r, { tree: before.tree, parent: null, ref, message: "baseline" });
    expect(sh(dir, "rev-parse", "--verify", ref).trim()).toMatch(/^[0-9a-f]{40}$/);

    await write("keep.txt", "v2\n");
    await write("deep/nested/added.txt", "new\n");
    await rm(path.join(dir, "readme.md"));
    const result = await restore(r, before.tree);
    expect(await read("keep.txt")).toBe("v1\n");
    expect(await read("readme.md")).toBe("hello\n");
    expect(existsSync(path.join(dir, "deep"))).toBe(false);
    expect(result.deleted).toEqual(["deep/nested/added.txt"]);
    // Nothing was staged: the index still matches HEAD except for the untracked keep.txt.
    expect(sh(dir, "diff", "--cached", "--name-only")).toBe("");
  });

  it("handles names git would read as pathspec magic, odd whitespace and unicode", async () => {
    const r = await repo();
    // Windows cannot hold ":" or "*" in names; elsewhere they would trigger pathspec magic.
    const names = ["[glob] (x).txt", "space before .txt", "naïve 中文.md", "#hash.txt"];
    if (process.platform !== "win32") names.push(":colon.txt", "*star.txt", "ends in space ");
    for (const name of names) await write(name, `${name}\n`);
    const snap = await snapshot(r);
    for (const name of names) await rm(path.join(dir, name));
    await write("[brackets].txt", "x");
    await restore(r, snap.tree);
    for (const name of names) expect(await read(name)).toBe(`${name}\n`);
    expect(existsSync(path.join(dir, "[brackets].txt"))).toBe(false);
  });

  it("records files over the size cap instead of capturing them", async () => {
    const r = await repo();
    await write("big.bin", "x".repeat(2048));
    const snap = await snapshot(r, { maxFileBytes: 1024, timeoutMs: 10_000 });
    expect(snap.skipped).toEqual([{ path: "big.bin", reason: "too-large" }]);
  });

  it("skips an untracked nested repository and keeps CRLF content byte for byte", async () => {
    const r = await repo();
    await initRepo(path.join(dir, "vendor", "lib"));
    await write("crlf.txt", "a\r\nb\r\n");
    const snap = await snapshot(r);
    expect(snap.skipped).toEqual([{ path: "vendor/lib", reason: "nested-repo" }]);
    await write("crlf.txt", "changed");
    await restore(r, snap.tree);
    expect(await read("crlf.txt")).toBe("a\r\nb\r\n");
  });

  it("works in a repository with no commits and in a project inside a larger repository", async () => {
    await rm(dir, { recursive: true, force: true });
    await initRepo(dir, false);
    await write("a.txt", "a\n");
    const empty = await repo();
    const first = await snapshot(empty);
    await write("a.txt", "b\n");
    await restore(empty, first.tree);
    expect(await read("a.txt")).toBe("a\n");

    await write("app/inner.txt", "1\n");
    await write("other/outside.txt", "1\n");
    const sub = await openRepo(path.join(dir, "app"));
    if (!sub) throw new Error("no repo");
    expect(sub.prefix).toBe("app/");
    const snap = await snapshot(sub);
    await write("app/inner.txt", "2\n");
    await write("other/outside.txt", "2\n");
    await restore(sub, snap.tree);
    expect(await read("app/inner.txt")).toBe("1\n");
    // Outside the project folder nothing is touched.
    expect(await read("other/outside.txt")).toBe("2\n");
  });

  it("refuses a restore that would change a submodule", async () => {
    const r = await repo();
    const lib = await mkdtemp(path.join(tmpdir(), "cf-sub-"));
    try {
      await initRepo(lib);
      sh(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", lib, "lib");
      sh(dir, "commit", "-q", "-m", "sub");
      const before = await snapshot(r);
      await writeFile(path.join(dir, "lib", "readme.md"), "moved\n");
      // The submodule's clone has no identity of its own; CI machines have no global one.
      sh(
        path.join(dir, "lib"),
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "user.name=Test",
        "commit",
        "-q",
        "-am",
        "move",
      );
      await expect(restore(r, before.tree)).rejects.toBeInstanceOf(RestoreBlocked);
    } finally {
      await rm(lib, { recursive: true, force: true });
    }
  });

  it("lists per-file diffs with line counts, binary fallback and one file's patch", async () => {
    const r = await repo();
    const before = await snapshot(r);
    await write("readme.md", "hello\nworld\n");
    await write("src/a.ts", "export const a = 1;\n");
    await writeFile(path.join(dir, "img.png"), Buffer.from([0, 1, 2, 3, 0, 255]));
    const after = await snapshot(r);
    const files = await diffFiles(r, before.tree, after.tree);
    expect(files).toEqual([
      { path: "img.png", change: "added", additions: 0, deletions: 0, binary: true },
      { path: "readme.md", change: "modified", additions: 1, deletions: 0, binary: false },
      { path: "src/a.ts", change: "added", additions: 1, deletions: 0, binary: false },
    ]);
    const patch = await diffFile(r, before.tree, after.tree, "readme.md");
    expect(patch.patch).toContain("+world");
    expect(patch.patch?.startsWith("@@")).toBe(true);
    expect((await diffFile(r, before.tree, after.tree, "img.png")).binary).toBe(true);
    await write("huge.txt", "line\n".repeat(50_000));
    const huge = await snapshot(r);
    expect((await diffFile(r, after.tree, huge.tree, "huge.txt", 10_000)).tooLarge).toBe(true);
  });

  it("deletes a thread's hidden refs", async () => {
    const r = await repo();
    const snap = await snapshot(r);
    for (const name of ["a", "b"]) {
      await commitCheckpoint(r, {
        tree: snap.tree,
        parent: null,
        ref: `refs/codeforge/checkpoints/thr_x/${name}`,
        message: name,
      });
    }
    expect(await deleteRefs(r, "refs/codeforge/checkpoints/thr_x/")).toBe(2);
    expect((await git(["for-each-ref", "refs/codeforge"], { cwd: dir })).stdout).toBe("");
  });
});

describe("paths (S37)", () => {
  it("rejects .., absolute paths elsewhere and symlinks that lead outside", async () => {
    const outside = await mkdtemp(path.join(tmpdir(), "cf-out-"));
    try {
      await write("src/ok.ts", "");
      expect(await resolveInside(dir, "src/ok.ts")).toBe(path.join(dir, "src", "ok.ts"));
      expect(await resolveInside(dir, "src/not-yet.ts")).toBe(path.join(dir, "src", "not-yet.ts"));
      for (const bad of ["../x", "src/../../x", outside, path.join(outside, "f"), "a\0b"]) {
        await expect(resolveInside(dir, bad)).rejects.toMatchObject({
          code: "path_outside_project",
        });
      }
      await symlink(outside, path.join(dir, "link"), "junction");
      await expect(resolveInside(dir, "link/secret.txt")).rejects.toBeInstanceOf(PathError);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});
