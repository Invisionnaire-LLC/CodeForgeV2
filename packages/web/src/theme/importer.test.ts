import { describe, expect, it } from "vitest";
import { DARK } from "./builtin.ts";
import { contrast, parseColor } from "./colors.ts";
import { importThemeFile, importVsCodeTheme, pairThemes, parseJsonc } from "./importer.ts";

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
});
