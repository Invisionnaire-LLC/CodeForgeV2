import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DATA_DIR_MARKER, ensureDataDirectory, resolveDataDirectory } from "./dataDir.ts";

describe("resolveDataDirectory", () => {
  const base = { env: {}, homeDir: "/home/ada", buildKind: "installed" as const };

  it("prefers the flag, then CODEFORGE_HOME", () => {
    const env = { CODEFORGE_HOME: "/data/env" };
    expect(resolveDataDirectory({ ...base, env, platform: "linux", flag: "/data/flag" })).toEqual({
      path: "/data/flag",
      source: "flag",
    });
    expect(resolveDataDirectory({ ...base, env, platform: "linux" })).toEqual({
      path: "/data/env",
      source: "env",
    });
  });

  it("uses per-user app data on each platform", () => {
    expect(resolveDataDirectory({ ...base, platform: "linux" }).path).toBe(
      "/home/ada/.local/share/codeforge",
    );
    expect(
      resolveDataDirectory({ ...base, platform: "linux", env: { XDG_DATA_HOME: "/xdg" } }).path,
    ).toBe("/xdg/codeforge");
    expect(resolveDataDirectory({ ...base, platform: "darwin" }).path).toBe(
      "/home/ada/Library/Application Support/CodeForge",
    );
    expect(
      resolveDataDirectory({
        ...base,
        platform: "win32",
        homeDir: "C:\\Users\\ada",
        env: { LOCALAPPDATA: "C:\\Users\\ada\\AppData\\Local" },
      }).path,
    ).toBe("C:\\Users\\ada\\AppData\\Local\\CodeForge");
  });

  it("gives dev builds a different default from installed builds", () => {
    for (const platform of ["linux", "darwin", "win32"] as const) {
      const installed = resolveDataDirectory({ ...base, platform }).path;
      const dev = resolveDataDirectory({ ...base, platform, buildKind: "dev" }).path;
      expect(dev).not.toBe(installed);
    }
  });
});

describe("ensureDataDirectory", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "codeforge-datadir-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("creates the directory and claims it for the build kind", async () => {
    const dir = path.join(root, "nested", "home");
    const result = await ensureDataDirectory(dir, "dev", 123);
    expect(result).toEqual({ ok: true, value: { created: true } });
    const marker = JSON.parse(await readFile(path.join(dir, DATA_DIR_MARKER), "utf8"));
    expect(marker).toEqual({ format: 1, buildKind: "dev", createdAt: 123 });
  });

  it("reopens a directory of the same build kind", async () => {
    await ensureDataDirectory(root, "installed", 1);
    expect(await ensureDataDirectory(root, "installed", 2)).toEqual({
      ok: true,
      value: { created: false },
    });
  });

  it("refuses to let a dev build open an installed build's directory", async () => {
    await ensureDataDirectory(root, "installed", 1);
    const result = await ensureDataDirectory(root, "dev", 2);
    expect(result).toEqual({
      ok: false,
      error: { kind: "build-kind-mismatch", dir: root, expected: "dev", found: "installed" },
    });
  });

  it("reports a corrupt marker instead of overwriting it", async () => {
    await writeFile(path.join(root, DATA_DIR_MARKER), "{not json");
    const result = await ensureDataDirectory(root, "dev", 1);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe("marker-unreadable");
    expect(await readFile(path.join(root, DATA_DIR_MARKER), "utf8")).toBe("{not json");
  });
});
