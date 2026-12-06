import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { browseFolders } from "./folders.ts";

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-folders-"));
  for (const dir of ["beta", "Alpha", ".hidden", ".git", "gamma/inner"]) {
    await mkdir(path.join(root, dir), { recursive: true });
  }
  await writeFile(path.join(root, "notes.txt"), "not a folder");
  await symlink(path.join(root, "gamma"), path.join(root, "link-to-gamma"), "junction");
  await symlink(path.join(root, "gone"), path.join(root, "broken-link"), "junction").catch(
    () => {},
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("folders.browse", () => {
  it("lists folders only, sorted, hiding dot-folders unless asked", async () => {
    const listing = await browseFolders(root, false);
    expect(listing.path).toBe(path.resolve(root));
    expect(listing.parent).toBe(path.dirname(path.resolve(root)));
    expect(listing.folders.map((f) => f.name)).toEqual(["Alpha", "beta", "gamma", "link-to-gamma"]);
    expect(listing.folders[0]?.path).toBe(path.join(path.resolve(root), "Alpha"));
    expect(listing.git).toBe(true);
    expect(listing.truncated).toBe(false);

    const all = await browseFolders(root, true);
    expect(all.folders.map((f) => f.name)).toContain(".hidden");
  });

  it("starts at the home folder and refuses relative or missing paths", async () => {
    const home = await browseFolders(undefined, false);
    expect(home.path).toBe(home.home);
    expect(home.roots.length).toBeGreaterThan(0);
    await expect(browseFolders("relative/path", false)).rejects.toMatchObject({
      code: "validation_failed",
    });
    await expect(browseFolders(path.join(root, "nope"), false)).rejects.toMatchObject({
      code: "path_not_found",
    });
    await expect(browseFolders(path.join(root, "notes.txt"), false)).rejects.toMatchObject({
      code: "path_not_directory",
    });
  });

  it("has no parent at the top of the drive", async () => {
    const top = await browseFolders(path.parse(root).root, false);
    expect(top.parent).toBeNull();
  });
});
