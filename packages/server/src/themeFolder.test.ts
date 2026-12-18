import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { THEME_TOKENS, type ThemeView } from "@codeforge/contracts";
import { createIdGenerator, noopLogger, systemClock } from "@codeforge/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createThemeFolder } from "./themeFolder.ts";
import { createThemeFonts, createThemeImages } from "./themeFonts.ts";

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
    fonts: createThemeFonts({ dataDir: dir }),
    images: createThemeImages({ dataDir: dir }),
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

  it("keeps an image beside a theme and lists it in the theme (decision 375)", async () => {
    const { dir, folder, installed } = await setup();
    const image = Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG"), Buffer.alloc(60, 5)]);
    await writeFile(path.join(dir, "crest.png"), image);
    await writeFile(
      path.join(dir, "crest.json"),
      JSON.stringify({ name: "Crest", dark, images: [{ name: "crest", file: "crest.png" }] }),
    );
    await folder.start();
    const kept = installed[0]?.images?.[0];
    expect(kept?.name).toBe("crest");
    expect(await readFile(path.join(dir, "theme-images", kept?.file ?? ""))).toEqual(image);
    await folder.close();
  });

  it("keeps a font file beside a theme and lists it in the theme (decision 371)", async () => {
    const { dir, folder, installed } = await setup();
    const font = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(60, 7)]);
    await writeFile(path.join(dir, "orbit.woff2"), font);
    await writeFile(
      path.join(dir, "orbit.json"),
      JSON.stringify({
        name: "Orbit",
        dark,
        fonts: [{ family: "Orbit Sans", file: "orbit.woff2" }],
      }),
    );
    await folder.start();
    const kept = installed[0]?.fonts?.[0];
    expect(kept?.family).toBe("Orbit Sans");
    expect(kept?.file).toMatch(/^[0-9a-f]{64}\.woff2$/);
    expect(await readFile(path.join(dir, "theme-fonts", kept?.file ?? ""))).toEqual(font);
    await writeFile(
      path.join(dir, "fake.json"),
      JSON.stringify({ name: "Fake", dark, fonts: [{ family: "Fake", data: "aGVsbG8gd29ybGQ=" }] }),
    );
    await folder.rescan();
    expect(await readFile(path.join(dir, "fake.json.problem.txt"), "utf8")).toContain(
      "not a WOFF2, WOFF, TTF or OTF file",
    );
    await folder.close();
  });
});
