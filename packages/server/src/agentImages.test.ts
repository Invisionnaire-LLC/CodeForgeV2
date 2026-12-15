import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, symlink, truncate, utimes, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { createFakeClock, noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createAgentImages, fileNamed } from "./agentImages.ts";

const DAY = 24 * 60 * 60_000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

let dir: string;
let shots: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "codeforge-kept-"));
  shots = await mkdtemp(path.join(tmpdir(), "codeforge-shots-"));
});
afterEach(async () => {
  for (const d of [dir, shots]) await rm(d, { recursive: true, force: true });
});

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE items (thread_id TEXT, sequence INTEGER, kind TEXT, payload TEXT)");
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, deleted_at INTEGER)");
  db.exec("INSERT INTO threads VALUES ('thr_1', NULL), ('thr_2', NULL)");
  const remove = (id: string) =>
    db.prepare("UPDATE threads SET deleted_at = 1 WHERE id = ?").run(id);
  const clock = createFakeClock(Date.now());
  const images = createAgentImages({ db, dataDir: dir, clock, logger: noopLogger });
  let sequence = 0;
  const show = (threadId: string, payload: unknown) => {
    sequence += 1;
    db.prepare("INSERT INTO items VALUES (?, ?, 'tool-call', ?)").run(
      threadId,
      sequence,
      JSON.stringify(payload),
    );
  };
  return { images, clock, show, remove };
}
const stored = () => readdir(path.join(dir, "images")).catch(() => []);

async function get(images: ReturnType<typeof setup>["images"], address: string) {
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    void images.serve(url.pathname.split("/").pop() ?? "", url.searchParams, res).then((ok) => {
      if (!ok) res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}${address}`);
    return {
      status: response.status,
      headers: response.headers,
      body: Buffer.from(await response.arrayBuffer()),
    };
  } finally {
    server.close();
  }
}

describe("images an agent looked at, made or got from a tool (decision 329)", () => {
  it("keeps what the file held then, whatever becomes of it", async () => {
    const { images } = setup();
    const file = path.join(shots, "view.png");
    await writeFile(file, PNG);
    const first = images.keep({ path: file });
    expect(first).toMatch(/^[0-9a-f]{64}\.png$/);
    expect(images.keep({ path: pathToFileURL(file).href })).toBe(first);
    expect(await stored()).toEqual([first]);
    // The same name, drawn again: a second image, and the first one is still there.
    await writeFile(file, JPEG);
    const second = images.keep({ path: file });
    expect(second).toMatch(/\.jpg$/);
    await rm(file);
    const served = await get(images, images.signedUrl(first ?? "") ?? "");
    expect(served.status).toBe(200);
    expect(served.body.equals(PNG)).toBe(true);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
    expect(served.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("keeps bytes that came without a file", () => {
    const { images } = setup();
    expect(images.keep({ base64: PNG.toString("base64") })).toMatch(/\.png$/);
  });

  it("keeps only real images, by their first bytes, up to 20 MB", async () => {
    const { images } = setup();
    const text = path.join(shots, "notes.png");
    await writeFile(text, "these are notes, not a picture");
    const huge = path.join(shots, "huge.png");
    await writeFile(huge, PNG);
    await truncate(huge, 21 * 1024 * 1024);
    for (const named of [text, huge, shots, path.join(shots, "none.png"), "view.png", "a\0b", ""]) {
      expect(images.keep({ path: named }), named).toBeNull();
    }
    expect(images.keep({ path: "https://example.com/a.png" })).toBeNull();
    expect(images.keep({ base64: Buffer.from("<svg/>").toString("base64") })).toBeNull();
    expect(existsSync(path.join(dir, "images"))).toBe(false);
  });

  it.skipIf(process.platform === "win32")("does not wait on a pipe named as an image", () => {
    const { images } = setup();
    const pipe = path.join(shots, "pipe.png");
    execFileSync("mkfifo", [pipe]);
    expect(images.keep({ path: pipe })).toBeNull();
  });

  it("serves only through a signed address, for ten minutes", async () => {
    const { images, clock } = setup();
    const image = images.keep({ base64: PNG.toString("base64") }) ?? "";
    const address = images.signedUrl(image) ?? "";
    expect((await get(images, address)).status).toBe(200);
    expect((await get(images, `${address}x`)).status).toBe(404);
    expect((await get(images, `/api/agent-images/${image}`)).status).toBe(404);
    clock.advance(11 * 60_000);
    expect((await get(images, address)).status).toBe(404);
    expect(images.signedUrl(`${"0".repeat(64)}.png`)).toBeNull();
    expect(images.signedUrl("../codeforge.db")).toBeNull();
  });

  it("finds the latest copy of a file this thread's agent reported, and no other thread's", async () => {
    const { images, show } = setup();
    const file = path.join(shots, "view.png");
    const a = images.keep({ base64: PNG.toString("base64") }) ?? "";
    const b = images.keep({ base64: JPEG.toString("base64") }) ?? "";
    show("thr_1", { images: [{ image: a, path: file }] });
    show("thr_1", { images: [{ image: b, path: file }] });
    show("thr_1", { summary: file });
    expect(images.keptFrom("thr_1", file)).toBe(b);
    expect(images.keptFrom("thr_1", pathToFileURL(file).href)).toBe(b);
    expect(images.keptFrom("thr_1", path.join(shots, "other.png"))).toBeNull();
    expect(images.keptFrom("thr_2", file)).toBeNull();
  });

  it("gives nothing of a deleted thread, and sweeps its copies", async () => {
    const { images, show, remove } = setup();
    const file = path.join(shots, "view.png");
    const image = images.keep({ base64: PNG.toString("base64") }) ?? "";
    show("thr_1", { images: [{ image, path: file }] });
    const old = new Date(Date.now() - 2 * DAY);
    await utimes(path.join(dir, "images", image), old, old);
    expect(await images.sweep()).toBe(0);
    remove("thr_1");
    expect(images.keptFrom("thr_1", file)).toBeNull();
    expect(await images.sweep()).toBe(1);
  });

  it("never reaches another computer for a Windows path: only drives and WSL", () => {
    const named = (file: string) => fileNamed(file, "win32");
    expect(named("C:\\shots\\a.png")).toBe("C:\\shots\\a.png");
    expect(named("file:///C:/shots/a.png")).toBe("C:\\shots\\a.png");
    expect(named("\\\\wsl.localhost\\Ubuntu\\a.png")).toBe("\\\\wsl.localhost\\Ubuntu\\a.png");
    for (const file of [
      "\\\\host\\share\\a.png",
      "//host/share/a.png",
      "file://host/share/a.png",
      "\\\\wsl.localhost.evil.com\\share\\a.png",
      "\\\\wsl.localhost@80\\share\\a.png",
      "\\\\?\\UNC\\host\\share\\a.png",
      "\\\\.\\pipe\\a.png",
      "\\shots\\a.png",
    ]) {
      expect(named(file), file).toBeNull();
    }
  });

  it("sweeps copies no item lists after a day", async () => {
    const { images, show } = setup();
    const kept = images.keep({ base64: PNG.toString("base64") }) ?? "";
    const orphan = images.keep({ base64: JPEG.toString("base64") }) ?? "";
    show("thr_1", { images: [{ image: kept }] });
    expect(await images.sweep()).toBe(0);
    const old = new Date(Date.now() - 2 * DAY);
    for (const name of [kept, orphan]) await utimes(path.join(dir, "images", name), old, old);
    // Reported again just now, its item not recorded yet: it stays.
    images.keep({ base64: JPEG.toString("base64") });
    expect(await images.sweep()).toBe(0);
    await utimes(path.join(dir, "images", orphan), old, old);
    expect(await images.sweep()).toBe(1);
    expect(await stored()).toEqual([kept]);
  });

  it.skipIf(process.platform === "win32")("follows a link to the image it names", async () => {
    const { images } = setup();
    await writeFile(path.join(shots, "real.png"), PNG);
    await symlink(path.join(shots, "real.png"), path.join(shots, "latest.png"));
    expect(images.keep({ path: path.join(shots, "latest.png") })).toMatch(/\.png$/);
  });
});
