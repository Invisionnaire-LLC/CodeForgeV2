import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { THEME_TOKENS } from "@codeforge/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { readThemeFile } from "./themeFile.ts";
import { createThemeFonts } from "./themeFonts.ts";

const dark = Object.fromEntries(THEME_TOKENS.map((token) => [token, "#101010"]));
const woff2 = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(40, 1)]);
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function store() {
  const dir = await mkdtemp(path.join(tmpdir(), "cf-theme-file-"));
  dirs.push(dir);
  return { dir, store: createThemeFonts({ dataDir: dir }) };
}

describe("a theme file's fonts and shader (decisions 371, 373)", () => {
  it("keeps fonts given as base64 or by path, once each", async () => {
    const { dir, store: fonts } = await store();
    const file = path.join(dir, "Orbit.woff2");
    await writeFile(file, woff2);
    const read = await readThemeFile(
      {
        name: "Orbit",
        dark,
        fonts: [
          { family: "Orbit", data: woff2.toString("base64") },
          { family: "Orbit", weight: "700", path: file },
        ],
        shader: { code: "void mainImage(out vec4 c, in vec2 p) { c = vec4(1.0); }" },
      },
      { store: fonts },
    );
    if (!read.ok) throw new Error(read.problem);
    const [a, b] = read.theme.fonts ?? [];
    expect(a?.file).toMatch(/^[0-9a-f]{64}\.woff2$/);
    expect(b).toEqual({ family: "Orbit", weight: "700", file: a?.file });
    expect(read.theme.shader?.code).toContain("mainImage");
  });

  it("says what is wrong with a font in words an agent can act on", async () => {
    const { store: fonts } = await store();
    const check = async (font: object) => {
      const read = await readThemeFile({ name: "X", dark, fonts: [font] }, { store: fonts });
      return read.ok ? "ok" : read.problem;
    };
    expect(await check({ family: "X" })).toContain("exactly one of file, path or data");
    expect(await check({ family: "X", path: "fonts/x.woff2" })).toContain("must be absolute");
    expect(await check({ family: "X", data: "bm90IGEgZm9udA==" })).toContain("not a WOFF2");
    expect(await check({ family: "X", file: "x.woff2" })).toContain("no such font file");
    expect(await check({ family: "X; }", data: "AA==" })).toContain("fonts.0.family");
  });

  it("refuses a shader that is too long", async () => {
    const { store: fonts } = await store();
    const read = await readThemeFile(
      { name: "X", dark, shader: { code: "x".repeat(20_001) } },
      { store: fonts },
    );
    expect(read.ok ? "" : read.problem).toContain("shader.code");
  });
});
