import { ThemeView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { resolveTheme, showsDark, styleVars } from "./apply.ts";
import { BUILTIN_VIEWS, CYBER, DARK, LIGHT } from "./builtin.ts";

const theme = (light: boolean, dark: boolean): ThemeView => ({
  id: "t",
  name: "T",
  light: light ? { ...LIGHT, accent: "#ff0000" } : null,
  dark: dark ? { ...DARK, accent: "#00ff00" } : null,
  customCss: "",
  source: "codeforge",
});

describe("resolving a theme (10)", () => {
  it("follows the system for two-mode themes and switches the app for one-mode themes", () => {
    expect(resolveTheme("t", [theme(true, true)], true)).toMatchObject({ mode: "dark" });
    expect(resolveTheme("t", [theme(true, true)], false)).toMatchObject({ mode: "light" });
    expect(resolveTheme("t", [theme(false, true)], false)).toMatchObject({ mode: "dark" });
    expect(resolveTheme("light", [], true)).toMatchObject({ mode: "light", tokens: LIGHT });
    expect(resolveTheme("system", [], true)).toMatchObject({ tokens: null, known: true });
  });

  it("marks an uninstalled theme as unknown so the client falls back", () => {
    expect(resolveTheme("gone", [], false)).toMatchObject({ known: false, tokens: null });
  });

  it("marks the page dark from the theme's mode, or the system's when it has none (decision 283)", () => {
    expect(showsDark("dark", false)).toBe(true);
    expect(showsDark("light", true)).toBe(false);
    expect(showsDark(null, true)).toBe(true);
    expect(showsDark(null, false)).toBe(false);
  });

  it("built-in themes win over an installed one of the same id, and Cyber is dark (decision 368)", () => {
    const impostor = { ...theme(true, false), id: "cyber" };
    expect(resolveTheme("cyber", [impostor], false)).toMatchObject({
      mode: "dark",
      tokens: CYBER.dark,
      style: { canvas: "grid", radius: 4 },
    });
  });

  it("the built-in themes are valid themes", () => {
    for (const view of BUILTIN_VIEWS) expect(ThemeView.safeParse(view).success).toBe(true);
  });

  it("turns a theme's style into variables, empty for what it leaves to the stylesheet", () => {
    expect(styleVars({ radius: 2, density: "compact", fontCode: "Fira Code" })).toEqual({
      "--font-ui": "",
      "--font-code": "Fira Code",
      "--radius": "2px",
      "--radius-small": "0px",
      "--spacing": "0.22rem",
    });
    expect(Object.values(styleVars({})).every((v) => v === "")).toBe(true);
  });
});
