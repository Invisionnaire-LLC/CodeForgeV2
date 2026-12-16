import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { desktopCommand, linkAction } from "./fileLinks.ts";

let base: string;
let root: string;
const at = (...names: string[]) => path.join(base, ...names);

beforeEach(async () => {
  base = await realpath(await mkdtemp(path.join(tmpdir(), "cf-links-")));
  root = at("app");
  await mkdir(root);
  await mkdir(at("out", "Tool.app", "Contents"), { recursive: true });
  for (const file of [
    "app/a.ts",
    "app/plan.pdf",
    "out/City - 03.PDF",
    "out/all.zip",
    "out/run.command",
  ])
    await writeFile(at(file), "x");
});
afterEach(() => rm(base, { recursive: true, force: true }));

describe("a file link opens wherever the file is (decision 359)", () => {
  it("sends the thread's files to the editor and documents to their usual app", async () => {
    expect(await linkAction(root, "a.ts")).toEqual({ how: "edit", file: at("app", "a.ts") });
    expect(await linkAction(root, "plan.pdf")).toMatchObject({ how: "open" });
    expect(await linkAction(root, at("out", "City - 03.PDF"))).toEqual({
      how: "open",
      file: at("out", "City - 03.PDF"),
    });
  });

  it("only shows other files outside the folder, and never opens one that could run", async () => {
    for (const name of ["all.zip", "run.command"]) {
      expect(await linkAction(root, at("out", name))).toEqual({
        how: "show",
        file: at("out", name),
      });
    }
  });

  it("shows a folder by its first entry, so an app that is a folder never starts", async () => {
    expect(await linkAction(root, at("out"))).toEqual({
      how: "show",
      file: at("out", "City - 03.PDF"),
    });
    expect(await linkAction(root, at("out", "Tool.app"))).toEqual({
      how: "show",
      file: at("out", "Tool.app", "Contents"),
    });
  });

  it.skipIf(process.platform === "win32")(
    "goes by what a link leads to, not its name",
    async () => {
      await symlink(at("out", "run.command"), at("app", "notes.pdf"));
      expect(await linkAction(root, "notes.pdf")).toEqual({
        how: "show",
        file: at("out", "run.command"),
      });
    },
  );

  it("says when the file is gone", async () => {
    await expect(linkAction(root, at("out", "gone.pdf"))).rejects.toMatchObject({
      code: "path_not_found",
    });
  });

  it("asks each system's file manager", () => {
    expect(desktopCommand("show", "/a b/c.zip", "darwin").args).toEqual(["-R", "/a b/c.zip"]);
    expect(desktopCommand("show", "C:\\a b\\c.zip", "win32").args).toEqual([
      '/select,"C:\\a b\\c.zip"',
    ]);
    expect(desktopCommand("show", "/a b/c.zip", "linux").args).toEqual(["/a b"]);
    expect(desktopCommand("open", "/a b/c.pdf", "linux").args).toEqual(["/a b/c.pdf"]);
  });
});
