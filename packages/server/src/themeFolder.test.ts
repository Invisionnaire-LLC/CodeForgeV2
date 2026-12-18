import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { THEME_TOKENS, type ThemeView } from "@codeforge/contracts";
import { createIdGenerator, noopLogger, systemClock } from "@codeforge/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createThemeFolder } from "./themeFolder.ts";

const dark = Object.fromEntries(THEME_TOKENS.map((token) => [token, "#101010"]));
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function setup() {
  const dir = await mkdtemp(path.join(tmpdir(), "cf-themes-"));
  dirs.push(dir);
  const installed: ThemeView[] = [];
  const submitted: unknown[] = [];
  const folder = createThemeFolder({
    dir,
    ids: createIdGenerator(systemClock),
    logger: noopLogger,
    themes: () => installed,
    engine: {
      submit: (_id, command) => {
        submitted.push(command);
        const { theme } = (command as { payload: { theme: ThemeView } }).payload;
        installed.splice(0, installed.length, ...installed.filter((t) => t.id !== theme.id), theme);
        return { status: "accepted" } as never;
      },
    },
  });
  return { dir, folder, installed, submitted };
}

describe("the themes folder (decision 369)", () => {
  it("installs a theme file, writes its README, and installs it again only when it changes", async () => {
    const { dir, folder, installed, submitted } = await setup();
    await writeFile(path.join(dir, "neon.json"), JSON.stringify({ name: "Neon", dark }));
    await folder.start();
    expect(await readFile(path.join(dir, "README.md"), "utf8")).toContain("# CodeForge themes");
    expect(installed.map((t) => t.id)).toEqual(["neon"]);
    await folder.rescan();
    expect(submitted).toHaveLength(1);
    await writeFile(
      path.join(dir, "neon.json"),
      JSON.stringify({ name: "Neon", dark, style: { canvas: "grid" } }),
    );
    await folder.rescan();
    expect(submitted).toHaveLength(2);
    expect(installed[0]?.style).toEqual({ canvas: "grid" });
    await folder.close();
  });

  it("writes why a file cannot be read beside it, and removes the note once it is right", async () => {
    const { dir, folder, installed } = await setup();
    await writeFile(path.join(dir, "half.json"), JSON.stringify({ name: "Half", dark: {} }));
    await folder.start();
    const note = path.join(dir, "half.json.problem.txt");
    expect(await readFile(note, "utf8")).toContain("every base color");
    expect(installed).toEqual([]);
    await writeFile(path.join(dir, "half.json"), JSON.stringify({ name: "Half", dark }));
    await folder.rescan();
    await expect(readFile(note, "utf8")).rejects.toThrow();
    expect(installed.map((t) => t.id)).toEqual(["half"]);
    await folder.close();
  });
});
