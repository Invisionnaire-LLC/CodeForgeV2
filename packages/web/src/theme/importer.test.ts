import { describe, expect, it } from "vitest";
import { CYBER, DARK } from "./builtin.ts";
import { contrast, parseColor } from "./colors.ts";
import {
  exportTheme,
  importThemeFile,
  importVsCodeTheme,
  pairThemes,
  parseJsonc,
} from "./importer.ts";

const vscode = (colors: Record<string, string>, extra: object = {}) =>
  `// A theme file, as VS Code writes them
{
  "name": "Night Owl", /* inline comment */
  "type": "dark",
  "colors": ${JSON.stringify(colors)},
  "tokenColors": [],
  ${Object.entries(extra)
    .map(([k, v]) => `"${k}": ${JSON.stringify(v)},`)
    .join("\n")}
}`;

const ok = (result: ReturnType<typeof importVsCodeTheme>) => {
  if (!result.ok) throw new Error(result.reason);
  return result.imported;
};

describe("theme import (S70, 10)", () => {
  it("reads JSON with comments and trailing commas", () => {
    expect(parseJsonc('{ "a": "http://x", // c\n "b": [1, 2,], }')).toEqual({
      a: "http://x",
      b: [1, 2],
    });
  });

  it("maps a VS Code theme, blends translucent colors and falls back for missing ones", () => {
    const imported = ok(
      importVsCodeTheme(
        vscode({
          "editor.background": "#011627",
          "editor.foreground": "#d6deeb",
          "list.hoverBackground": "#ffffff20",
          focusBorder: "#122d42",
          "button.background": "#7e57c2",
          "button.foreground": "#ffffff",
        }),
        "night-owl.json",
      ),
    );
    const dark = imported.theme.dark;
    expect(imported.theme).toMatchObject({
      id: "night-owl",
      name: "Night Owl",
      light: null,
      source: "vscode",
    });
    expect(dark?.card).toBe("#011627");
    expect(dark?.text).toBe("#d6deeb");
    // White at alpha 0x20 (12.5%) over the background, not a translucent value.
    expect(dark?.hover).toBe("#213342");
    // The focus border is too dim to see; the button color is the accent.
    expect(dark?.accent).toBe("#7e57c2");
    expect(dark?.["accent-text"]).toBe("#ffffff");
    expect(imported.fallbacks).toContain("warning");
    expect(dark?.warning).toBe(DARK.warning);
  });

  it("replaces text that misses 4.5:1 and says so", () => {
    const imported = ok(
      importVsCodeTheme(
        vscode(
          { "editor.background": "#ffffff", "editor.foreground": "#dddddd" },
          { type: "light" },
        ),
        "pale.json",
      ),
    );
    expect(imported.theme.light?.text).toBe("#000000");
    expect(imported.lowContrast).toContain("text/card");
    const text = parseColor(imported.theme.light?.text);
    const card = parseColor(imported.theme.light?.card);
    if (!text || !card) throw new Error("colors");
    expect(contrast(text, card)).toBeGreaterThanOrEqual(4.5);
  });

  it("refuses files that are not themes or have no editor background", () => {
    expect(importVsCodeTheme("{ nope", "x.json")).toEqual({ ok: false, reason: "not-json" });
    expect(importVsCodeTheme('{ "name": "x" }', "x.json")).toEqual({
      ok: false,
      reason: "not-a-theme",
    });
    expect(importVsCodeTheme(vscode({ "editor.foreground": "#ffffff" }), "x.json")).toEqual({
      ok: false,
      reason: "no-background",
    });
    expect(importVsCodeTheme("x".repeat(300 * 1024), "x.json")).toEqual({
      ok: false,
      reason: "too-large",
    });
  });

  it("decides the mode from the background when the file does not say", () => {
    const imported = ok(
      importVsCodeTheme(
        '{ "name": "Paper", "colors": { "editor.background": "#fafafa" } }',
        "paper.json",
      ),
    );
    expect(imported.theme.light).not.toBeNull();
    expect(imported.theme.dark).toBeNull();
  });

  it("pairs the light and dark files of one theme into a two-mode theme", () => {
    const light = ok(
      importVsCodeTheme(
        '{ "name": "Solar Light", "type": "light", "colors": { "editor.background": "#fdf6e3" } }',
        "a.json",
      ),
    );
    const dark = ok(
      importVsCodeTheme(
        '{ "name": "Solar Dark", "type": "dark", "colors": { "editor.background": "#002b36" } }',
        "b.json",
      ),
    );
    const [paired, ...rest] = pairThemes([light, dark]);
    expect(rest).toEqual([]);
    expect(paired?.theme).toMatchObject({ id: "solar", name: "Solar" });
    expect(paired?.theme.light?.card).toBe("#fdf6e3");
    expect(paired?.theme.dark?.card).toBe("#002b36");
  });

  it("reads CodeForge's own theme files", () => {
    const result = importThemeFile(
      JSON.stringify({ name: "Mine", dark: { accent: "#ff8800" }, customCss: ".x{}" }),
      "mine.json",
    );
    if (!result.ok) throw new Error(result.reason);
    expect(result.imported.theme).toMatchObject({
      id: "mine",
      source: "codeforge",
      light: null,
      customCss: ".x{}",
    });
    expect(result.imported.theme.dark?.accent).toBe("#ff8800");
    expect(result.imported.theme.dark?.card).toBe(DARK.card);
  });

  it("takes extra colors from a VS Code theme: surfaces, terminal and code (decision 368)", () => {
    const imported = ok(
      importVsCodeTheme(
        vscode(
          {
            "editor.background": "#011627",
            "editor.foreground": "#d6deeb",
            "sideBar.background": "#011122",
            "terminal.ansiRed": "#ef5350",
            "terminal.ansiBrightCyan": "#7fdbca",
          },
          {
            tokenColors: [
              { scope: "comment", settings: { foreground: "#637777" } },
              { scope: ["keyword", "storage.type"], settings: { foreground: "#c792ea" } },
              // Too dark to read on the card: left to the stylesheet.
              { scope: "string", settings: { foreground: "#021a2b" } },
            ],
          },
        ),
        "night-owl.json",
      ),
    );
    expect(imported.theme.dark).toMatchObject({
      sidebar: "#011122",
      "term-red": "#ef5350",
      "term-bright-cyan": "#7fdbca",
      "syntax-comment": "#637777",
      "syntax-keyword": "#c792ea",
      "syntax-type": "#c792ea",
    });
    expect(imported.theme.dark?.["syntax-string"]).toBeUndefined();
  });

  it("exports a theme as a file that imports back the same, style and CSS included", () => {
    const theme = {
      ...CYBER,
      id: "my-cyber",
      name: "My Cyber",
    };
    const back = importThemeFile(exportTheme(theme), "my-cyber.json");
    if (!back.ok) throw new Error(back.reason);
    expect(back.imported.theme).toEqual(theme);
  });

  it("carries fonts and a shader through export and import (decisions 371, 373)", () => {
    const file = `${"a".repeat(64)}.woff2`;
    const theme = {
      ...CYBER,
      id: "glow",
      name: "Glow",
      fonts: [{ family: "Orbit Sans", weight: "100 900", file }],
      shader: {
        code: "void mainImage(out vec4 c, in vec2 p) { c = vec4(cfAccent, 1.0); }",
        speed: 0.5,
      },
    };
    // Without the font's bytes the file names it; the same server still has it.
    const kept = importThemeFile(exportTheme(theme), "glow.json");
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.imported.theme).toEqual(theme);
    // With them, the file carries the font as base64, to be kept again where it is imported.
    const carried = importThemeFile(exportTheme(theme, { [file]: "d09GMgABAAA=" }), "glow.json");
    if (!carried.ok) throw new Error(carried.reason);
    expect(carried.imported.theme.fonts).toBeUndefined();
    expect(carried.imported.carried).toEqual([
      { font: { family: "Orbit Sans", weight: "100 900" }, data: "d09GMgABAAA=" },
    ]);
    expect(carried.imported.theme.shader).toEqual(theme.shader);
  });

  it("carries images through export and import (decision 375)", () => {
    const file = `${"b".repeat(64)}.png`;
    const theme = { ...CYBER, id: "art", name: "Art", images: [{ name: "frame", file }] };
    const kept = importThemeFile(exportTheme(theme), "art.json");
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.imported.theme).toEqual(theme);
    const carried = importThemeFile(exportTheme(theme, {}, { [file]: "iVBORw0KGgo=" }), "art.json");
    if (!carried.ok) throw new Error(carried.reason);
    expect(carried.imported.theme.images).toBeUndefined();
    expect(carried.imported.carriedImages).toEqual([{ name: "frame", data: "iVBORw0KGgo=" }]);
    // A name that could end a CSS variable, or one used twice, is left out.
    const odd = importThemeFile(
      JSON.stringify({
        name: "Odd",
        dark: DARK,
        images: [
          { name: "a; } body {", file },
          { name: "frame", file },
          { name: "frame", file },
        ],
      }),
      "odd.json",
    );
    if (!odd.ok) throw new Error(odd.reason);
    expect(odd.imported.theme.images).toEqual([{ name: "frame", file }]);
  });

  it("carries its preview through export and import (decision 382)", () => {
    const file = `${"c".repeat(64)}.webp`;
    const images = [{ name: "shot", file }];
    const theme = { ...CYBER, id: "shot", name: "Shot", images, preview: "shot" };
    const kept = importThemeFile(exportTheme(theme), "shot.json");
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.imported.theme).toEqual(theme);
    const odd = importThemeFile(
      JSON.stringify({ name: "Odd", dark: DARK, preview: "} body {" }),
      "odd.json",
    );
    if (!odd.ok) throw new Error(odd.reason);
    expect(odd.imported.theme.preview).toBeUndefined();
  });

  it("carries particles through export and import (decision 379)", () => {
    const particles = [{ target: "[data-module=chat]", count: 30, from: "top" as const }];
    const theme = { ...CYBER, id: "rain", name: "Rain", particles };
    const kept = importThemeFile(exportTheme(theme), "rain.json");
    if (!kept.ok) throw new Error(kept.reason);
    expect(kept.imported.theme).toEqual(theme);
    // Emitters that are not valid are left out, the rest of the theme kept.
    const odd = importThemeFile(
      JSON.stringify({ name: "Odd", dark: DARK, particles: [{ target: "", count: 3 }] }),
      "odd.json",
    );
    if (!odd.ok) throw new Error(odd.reason);
    expect(odd.imported.theme.particles).toBeUndefined();
  });

  it("keeps only the valid parts of a theme file's style", () => {
    const file = JSON.stringify({
      name: "Odd",
      dark: DARK,
      style: { radius: 99, canvas: "grid", fontUi: "Inter; } body { display: none" },
    });
    const back = importThemeFile(file, "odd.json");
    if (!back.ok) throw new Error(back.reason);
    expect(back.imported.theme.style).toEqual({ canvas: "grid" });
  });
});
