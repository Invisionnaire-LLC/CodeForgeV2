import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { git } from "./git.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "cf-git-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("git", () => {
  it("reports a missing project folder as missing, not as git being absent", async () => {
    const gone = path.join(dir, "gone");
    await expect(git(["status"], { cwd: gone })).rejects.toMatchObject({
      name: "GitError",
      code: "workspace_missing",
      message: `The project folder is missing: ${gone}`,
    });

    const file = path.join(dir, "a-file");
    await writeFile(file, "x");
    await expect(git(["status"], { cwd: file })).rejects.toMatchObject({
      code: "workspace_missing",
    });

    // Git itself is found: the same call in a folder that exists runs.
    const version = await git(["--version"], { cwd: dir });
    expect(version.stdout).toMatch(/^git version /);
  });

  it("turns a failure spawn throws, not only one it reports, into a git error", async () => {
    // Node throws some spawn failures from spawn itself: on Linux and macOS the file in a
    // folder's place above is one (ENOTDIR). A path with a NUL in it is thrown on every system.
    await expect(git(["status"], { cwd: `${dir}\0` })).rejects.toMatchObject({
      name: "GitError",
      code: "git_failed",
    });
  });
});
