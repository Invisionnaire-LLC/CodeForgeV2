import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createFakeClock } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createReplyImages, imagePath, imageTypeOf } from "./replyImages.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GIF = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00", "latin1");
const WEBP = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "latin1");

let root: string;
let project: string;
let temp: string;
let elsewhere: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "codeforge-images-"));
  project = path.join(root, "project");
  temp = path.join(root, "temp");
  elsewhere = path.join(root, "elsewhere");
  for (const dir of [project, temp, elsewhere]) await mkdir(dir);
  await mkdir(path.join(project, "shots"));
  await writeFile(path.join(project, "shots", "home.png"), PNG);
  await writeFile(path.join(project, "notes.png"), "these are notes, not a picture");
  await writeFile(path.join(temp, "screen.jpg"), JPEG);
  await writeFile(path.join(elsewhere, "secret.png"), PNG);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const images = (clock = createFakeClock()) => createReplyImages({ clock, tempDirs: [temp] });
const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);

describe("images a reply names are shown from the thread's folder (decision 237)", () => {
  it("tells an image by its first bytes, not its name", () => {
    expect(imageTypeOf(PNG)).toBe("image/png");
    expect(imageTypeOf(JPEG)).toBe("image/jpeg");
    expect(imageTypeOf(GIF)).toBe("image/gif");
    expect(imageTypeOf(WEBP)).toBe("image/webp");
    expect(imageTypeOf(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(imageTypeOf(Buffer.from("<!doctype html>"))).toBeNull();
    expect(imageTypeOf(Buffer.alloc(0))).toBeNull();
  });

  it("links an image in the thread's folder, by relative path, absolute path or file URL", async () => {
    const store = images();
    const file = path.join(project, "shots", "home.png");
    for (const named of ["shots/home.png", "./shots/home.png", file, pathToFileURL(file).href]) {
      const url = await store.link(project, named);
      expect(url, named).toMatch(/^\/api\/reply-images\/[\w-]{20,}$/);
      const opened = await store.open(tokenOf(url));
      expect(opened?.type).toBe("image/png");
      expect(opened?.size).toBe(PNG.length);
    }
  });

  it("gives one file one link while that link lasts", async () => {
    const store = images();
    expect(await store.link(project, "shots/home.png")).toBe(
      await store.link(project, "./shots/home.png"),
    );
  });

  it("links an image in a temporary folder, where agents save screenshots", async () => {
    const store = images();
    const url = await store.link(project, path.join(temp, "screen.jpg"));
    expect((await store.open(tokenOf(url)))?.type).toBe("image/jpeg");
  });

  it("refuses a file outside the thread's folder and the temporary folders", async () => {
    const store = images();
    await expect(store.link(project, path.join(elsewhere, "secret.png"))).rejects.toMatchObject({
      code: "path_outside_project",
    });
    await expect(store.link(project, "../elsewhere/secret.png")).rejects.toMatchObject({
      code: "path_outside_project",
    });
  });

  it("refuses a link inside the folder that leads outside it", async () => {
    await symlink(path.join(elsewhere, "secret.png"), path.join(project, "inside.png"));
    await expect(images().link(project, "inside.png")).rejects.toMatchObject({
      code: "path_outside_project",
    });
  });

  it("refuses a file that is not an image, whatever its name, and one that is missing", async () => {
    const store = images();
    await expect(store.link(project, "notes.png")).rejects.toMatchObject({
      code: "attachment_type_unsupported",
    });
    await expect(store.link(project, "missing.png")).rejects.toMatchObject({
      code: "path_not_found",
    });
    await expect(store.link(project, "shots")).rejects.toMatchObject({ code: "path_not_found" });
    await expect(store.link(project, "https://example.com/a.png")).rejects.toMatchObject({
      code: "path_not_found",
    });
  });

  it("never reaches another computer for a Windows path, unless the project is there", () => {
    const named = (requested: string, cwd = "C:\\work") =>
      imagePath(cwd, requested, ["C:\\Temp"], "win32");
    expect(named("shots/a.png")).toBe("C:\\work\\shots\\a.png");
    expect(named("D:\\a.png")).toBe("D:\\a.png");
    expect(named("file:///C:/work/a.png")).toBe("C:\\work\\a.png");
    for (const network of [
      "\\\\host\\share\\a.png",
      "//host/share/a.png",
      "file://host/share/a.png",
      "\\\\?\\UNC\\host\\share\\a.png",
      "\\\\.\\pipe\\a.png",
    ]) {
      expect(() => named(network), network).toThrow(/outside the project/);
    }
    // A project on a share, or in WSL, still shows its own images, and no other share's.
    expect(named("a.png", "\\\\nas\\code\\app")).toBe("\\\\nas\\code\\app\\a.png");
    expect(named("a.png", "\\\\wsl$\\Ubuntu\\app")).toBe("\\\\wsl$\\Ubuntu\\app\\a.png");
    expect(() => named("\\\\host\\share\\a.png", "\\\\nas\\code\\app")).toThrow(/outside/);
  });

  it("opens nothing for an unknown link, an expired one, or a file that stopped being an image", async () => {
    const clock = createFakeClock();
    const store = images(clock);
    expect(await store.open("nothing")).toBeNull();
    const url = await store.link(project, "shots/home.png");
    await writeFile(path.join(project, "shots", "home.png"), "<script>alert(1)</script>");
    expect(await store.open(tokenOf(url))).toBeNull();
    await writeFile(path.join(project, "shots", "home.png"), PNG);
    expect(await store.open(tokenOf(url))).not.toBeNull();
    clock.advance(11 * 60_000);
    expect(await store.open(tokenOf(url))).toBeNull();
  });
});
