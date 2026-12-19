import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { THEME_TOKENS } from "@codeforge/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { readThemeFile } from "./themeFile.ts";
import { createThemeFonts, createThemeImages } from "./themeFonts.ts";

const dark = Object.fromEntries(THEME_TOKENS.map((token) => [token, "#101010"]));
const woff2 = Buffer.concat([Buffer.from("wOF2"), Buffer.alloc(40, 1)]);
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
async function store() {
  const dir = await mkdtemp(path.join(tmpdir(), "cf-theme-file-"));
  dirs.push(dir);
  return {
    dir,
    store: createThemeFonts({ dataDir: dir }),
    images: createThemeImages({ dataDir: dir }),
  };
}

const png = Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG\r\n\x1a\n"), Buffer.alloc(40, 2)]);
const webp = Buffer.concat([
  Buffer.from("RIFF"),
  Buffer.alloc(4),
  Buffer.from("WEBP"),
  Buffer.alloc(30, 3),
]);

describe("a theme file's images (decision 375)", () => {
  it("keeps images given as base64, by path or beside the theme", async () => {
    const { dir, store: fonts, images } = await store();
    await writeFile(path.join(dir, "frame.webp"), webp);
    await writeFile(path.join(dir, "crest.png"), png);
    const read = await readThemeFile(
      {
        name: "Art",
        dark,
        images: [
          { name: "gem", data: `data:image/png;base64,${png.toString("base64")}` },
          { name: "crest", path: path.join(dir, "crest.png") },
          { name: "frame", file: "frame.webp" },
        ],
      },
      { store: fonts, images, folder: dir },
    );
    if (!read.ok) throw new Error(read.problem);
    const [gem, crest, frame] = read.theme.images ?? [];
    expect(gem?.file).toMatch(/^[0-9a-f]{64}\.png$/);
    expect(crest).toEqual({ name: "crest", file: gem?.file });
    expect(frame?.file).toMatch(/^[0-9a-f]{64}\.webp$/);
    expect(await images.has(frame?.file ?? "")).toBe(true);
  });

  it("says what is wrong with an image in words an agent can act on", async () => {
    const { store: fonts, images } = await store();
    const check = async (list: object[]) => {
      const read = await readThemeFile({ name: "X", dark, images: list }, { store: fonts, images });
      return read.ok ? "ok" : read.problem;
    };
    const data = png.toString("base64");
    expect(await check([{ name: "a" }])).toContain("exactly one of file, path or data");
    expect(await check([{ name: "a", path: "art/a.png" }])).toContain("must be absolute");
    // SVG can hold script: only raster images are kept.
    const svg = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>").toString("base64");
    expect(await check([{ name: "a", data: svg }])).toContain("not a PNG");
    expect(await check([{ name: "A b", data }])).toContain("images.0.name");
    expect(
      await check([
        { name: "a", data },
        { name: "a", data },
      ]),
    ).toContain('two are named "a"');
    expect(
      (await readThemeFile({ name: "X", dark, images: [{ name: "a", data }] }, { store: fonts }))
        .ok,
    ).toBe(false);
  });
});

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

describe("a theme file's preview (decision 382)", () => {
  it("names one of the images the theme carries", async () => {
    const { store: fonts, images } = await store();
    const data = png.toString("base64");
    const read = async (preview: string, list: object[]) => {
      const result = await readThemeFile(
        { name: "X", dark, preview, images: list },
        { store: fonts, images },
      );
      return result.ok ? result.theme.preview : result.problem;
    };
    expect(await read("shot", [{ name: "shot", data }])).toBe("shot");
    expect(await read("shot", [])).toContain('no image named "shot"');
    expect(await read("Shot!", [{ name: "shot", data }])).toContain("preview");
  });
});

describe("a theme file's particles (decision 379)", () => {
  it("keeps emitters and says what is wrong with one", async () => {
    const { store: fonts, images } = await store();
    const read = async (particles: object[], list: object[] = []) => {
      const result = await readThemeFile(
        { name: "X", dark, particles, images: list },
        { store: fonts, images },
      );
      return result.ok ? result.theme.particles : result.problem;
    };
    const rain = { target: "[data-module=chat]", count: 40, from: "top", speed: [20, 45] };
    expect(await read([rain])).toEqual([rain]);
    expect(await read([{ ...rain, count: 0 }])).toContain("particles.0.count");
    expect(await read([{ ...rain, colors: ["teal"] }])).toContain("particles.0.colors");
    expect(await read(Array.from({ length: 9 }, () => rain))).toContain("particles");
    expect(await read([{ ...rain, zIndex: 11 }])).toContain("particles.0.zIndex");
    expect(await read([{ ...rain, region: [0, 0, 0, 90] }])).toContain("particles.0.region");
    const behind = { ...rain, zIndex: 1, region: [0, 0, 300, 90], feather: 24, blend: "add" };
    expect(await read([behind])).toEqual([behind]);
    // An image particle names an image the theme carries.
    expect(await read([{ ...rain, image: "mote" }])).toContain('no image named "mote"');
    const data = png.toString("base64");
    expect(await read([{ ...rain, image: "mote" }], [{ name: "mote", data }])).toEqual([
      { ...rain, image: "mote" },
    ]);
  });
});
