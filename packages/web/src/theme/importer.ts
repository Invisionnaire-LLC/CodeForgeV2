import {
  THEME_EXTRA_TOKENS,
  THEME_TOKENS,
  type ThemeStyle,
  ThemeStyle as ThemeStyleSchema,
  type ThemeToken,
  type ThemeTokens,
  type ThemeView,
} from "@codeforge/contracts";
import { type BaseTokens, DARK, LIGHT } from "./builtin.ts";
import {
  blend,
  contrast,
  luminance,
  mix,
  parseColor,
  type Rgba,
  readableOn,
  toHex,
} from "./colors.ts";
import { slug } from "./ids.ts";

/** Theme files larger than this are refused (10, themes: VS Code import). */
const MAX_THEME_FILE = 256 * 1024;

type Mode = "light" | "dark";

export interface ImportedTheme {
  theme: ThemeView;
  /** Token pairs whose text missed 4.5:1 and fell back to black or white. */
  lowContrast: string[];
  /** Tokens the file did not give, taken from the built-in theme of its mode. */
  fallbacks: string[];
}

export type ImportResult = { ok: true; imported: ImportedTheme } | { ok: false; reason: string };

/** JSON with comments and trailing commas, as VS Code writes theme files. */
export function parseJsonc(text: string): unknown {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    const next = text[i + 1];
    if (inString) {
      out += c;
      if (c === "\\") {
        out += next ?? "";
        i += 1;
      } else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === "/" && next === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
    } else if (c === "/" && next === "*") {
      i += 2;
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) i += 1;
      i += 1;
    } else {
      out += c;
    }
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

const MIN_TEXT = 4.5;
const MIN_ACCENT = 3;

/**
 * Maps a VS Code color theme onto CodeForge tokens (10, themes): mode from the declared type or
 * the background's luminance; the accent is the first of focus, button, link, badge or progress
 * colors with visible contrast; text below 4.5:1 falls back to black or white; translucent
 * colors are blended onto their surface; anything missing comes from the built-in theme.
 */
export function importVsCodeTheme(text: string, fileName: string): ImportResult {
  if (text.length > MAX_THEME_FILE) return { ok: false, reason: "too-large" };
  let data: { name?: unknown; type?: unknown; colors?: unknown; tokenColors?: unknown };
  try {
    data = parseJsonc(text) as typeof data;
  } catch {
    return { ok: false, reason: "not-json" };
  }
  if (!data || typeof data !== "object") return { ok: false, reason: "not-json" };
  const colors = (data.colors && typeof data.colors === "object" ? data.colors : {}) as Record<
    string,
    unknown
  >;
  if (Object.keys(colors).length === 0 && !Array.isArray(data.tokenColors)) {
    return { ok: false, reason: "not-a-theme" };
  }
  const editorBg = parseColor(colors["editor.background"]);
  if (!editorBg) return { ok: false, reason: "no-background" };
  const card = blend(editorBg, { r: 0, g: 0, b: 0, a: 1 });

  const type = typeof data.type === "string" ? data.type.toLowerCase() : "";
  const mode: Mode = type.includes("light")
    ? "light"
    : type.includes("dark") || type.startsWith("hc")
      ? "dark"
      : luminance(card) > 0.4
        ? "light"
        : "dark";
  const base = mode === "light" ? LIGHT : DARK;
  const fallbacks: string[] = [];
  const lowContrast: string[] = [];

  /** The first opaque-blended color among the keys, over `surface`. */
  const pick = (keys: string[], surface: Rgba): Rgba | null => {
    for (const key of keys) {
      const c = parseColor(colors[key]);
      if (c) return blend(c, surface);
    }
    return null;
  };
  const bg =
    pick(
      ["sideBar.background", "activityBar.background", "editorGroupHeader.tabsBackground"],
      card,
    ) ?? mix({ r: 0, g: 0, b: 0, a: 1 }, card, mode === "dark" ? 0.25 : 0.05);
  const tokens: Partial<Record<(typeof THEME_TOKENS)[number], Rgba>> = { card, bg };

  const set = (token: (typeof THEME_TOKENS)[number], keys: string[], surface = card) => {
    const c = pick(keys, surface);
    if (c) tokens[token] = c;
  };
  set("card-border", ["panel.border", "editorGroup.border", "sideBar.border", "contrastBorder"]);
  set("text", ["editor.foreground", "foreground"]);
  set("text-muted", [
    "descriptionForeground",
    "editorLineNumber.foreground",
    "tab.inactiveForeground",
  ]);
  set("hover", ["list.hoverBackground", "toolbar.hoverBackground"]);
  set("active", [
    "list.activeSelectionBackground",
    "list.inactiveSelectionBackground",
    "editor.selectionBackground",
  ]);
  set("user-bubble", ["editor.selectionBackground", "editor.lineHighlightBackground"]);
  set("danger", ["errorForeground", "editorError.foreground", "terminal.ansiRed"]);
  set("warning", ["editorWarning.foreground", "terminal.ansiYellow"]);
  set("success", ["gitDecoration.addedResourceForeground", "terminal.ansiGreen"]);

  // The accent: the first candidate with visible contrast against the surfaces.
  for (const key of [
    "focusBorder",
    "button.background",
    "textLink.foreground",
    "badge.background",
    "progressBar.background",
  ]) {
    const c = pick([key], card);
    if (c && contrast(c, card) >= MIN_ACCENT) {
      tokens.accent = c;
      break;
    }
  }
  const accentText = pick(["button.foreground"], tokens.accent ?? card);
  if (tokens.accent) {
    tokens["accent-text"] =
      accentText && contrast(accentText, tokens.accent) >= MIN_TEXT
        ? accentText
        : readableOn(tokens.accent);
  }

  // Text must read on the card (4.5:1); otherwise black or white.
  const fix = (token: "text" | "text-muted" | "danger", min: number) => {
    const c = tokens[token];
    if (c && contrast(c, card) < min) {
      tokens[token] = readableOn(card);
      lowContrast.push(`${token}/card`);
    }
  };
  fix("text", MIN_TEXT);
  fix("text-muted", 3);
  fix("danger", 3);

  const out: Record<string, string> = {};
  for (const token of THEME_TOKENS) {
    const c = tokens[token];
    if (c) out[token] = toHex(c);
  }
  Object.assign(out, vsCodeExtras(colors, data.tokenColors, card));
  // Derived tokens follow the colors the file did give.
  if (!out["danger-soft"] && tokens.danger)
    out["danger-soft"] = toHex(mix(tokens.danger, card, 0.15));
  if (!out.idle && tokens["text-muted"]) out.idle = toHex(mix(tokens["text-muted"], card, 0.7));
  if (!out.focus && tokens.accent) out.focus = toHex(tokens.accent);
  for (const token of THEME_TOKENS) {
    if (!out[token]) {
      out[token] = base[token];
      fallbacks.push(token);
    }
  }

  const name =
    typeof data.name === "string" && data.name.trim()
      ? data.name.trim().slice(0, 80)
      : fileName.replace(/\.[^.]+$/, "") || "Imported theme";
  return {
    ok: true,
    imported: {
      theme: {
        id: slug(name),
        name,
        light: mode === "light" ? (out as ThemeTokens) : null,
        dark: mode === "dark" ? (out as ThemeTokens) : null,
        customCss: "",
        source: "vscode",
      },
      lowContrast,
      fallbacks,
    },
  };
}

/** The VS Code colors behind each extra token (decision 368); the first one given wins. */
const EXTRA_KEYS: Partial<Record<(typeof THEME_EXTRA_TOKENS)[number], string[]>> = {
  sidebar: ["sideBar.background"],
  topbar: ["titleBar.activeBackground"],
  composer: ["input.background"],
  selection: ["editor.selectionBackground"],
  "code-bg": ["textCodeBlock.background", "editor.background"],
  "diff-add": ["gitDecoration.addedResourceForeground", "terminal.ansiGreen"],
  "diff-del": ["gitDecoration.deletedResourceForeground", "terminal.ansiRed"],
  info: ["editorInfo.foreground"],
  "term-black": ["terminal.ansiBlack"],
  "term-red": ["terminal.ansiRed"],
  "term-green": ["terminal.ansiGreen"],
  "term-yellow": ["terminal.ansiYellow"],
  "term-blue": ["terminal.ansiBlue"],
  "term-magenta": ["terminal.ansiMagenta"],
  "term-cyan": ["terminal.ansiCyan"],
  "term-white": ["terminal.ansiWhite"],
  "term-bright-black": ["terminal.ansiBrightBlack"],
  "term-bright-red": ["terminal.ansiBrightRed"],
  "term-bright-green": ["terminal.ansiBrightGreen"],
  "term-bright-yellow": ["terminal.ansiBrightYellow"],
  "term-bright-blue": ["terminal.ansiBrightBlue"],
  "term-bright-magenta": ["terminal.ansiBrightMagenta"],
  "term-bright-cyan": ["terminal.ansiBrightCyan"],
  "term-bright-white": ["terminal.ansiBrightWhite"],
};

/** The TextMate scopes behind each syntax token; a rule for the scope or a parent of it counts. */
const SYNTAX_SCOPES: [ThemeToken, string[]][] = [
  ["syntax-comment", ["comment"]],
  ["syntax-keyword", ["keyword", "storage.modifier", "keyword.control"]],
  ["syntax-string", ["string"]],
  ["syntax-number", ["constant.numeric", "constant"]],
  ["syntax-function", ["entity.name.function", "support.function"]],
  ["syntax-type", ["entity.name.type", "storage.type", "support.type", "entity.name.class"]],
  ["syntax-variable", ["variable", "variable.other"]],
];

/**
 * The extra tokens a VS Code theme gives: surfaces, diff and terminal colors from `colors`, and
 * code colors from `tokenColors`. Code colors that would not read on the card (3:1) are left to
 * the stylesheet's mixes.
 */
function vsCodeExtras(
  colors: Record<string, unknown>,
  tokenColors: unknown,
  card: Rgba,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [token, keys] of Object.entries(EXTRA_KEYS)) {
    for (const key of keys ?? []) {
      const c = parseColor(colors[key]);
      if (c) {
        out[token] = toHex(blend(c, card));
        break;
      }
    }
  }
  const rules = Array.isArray(tokenColors) ? tokenColors : [];
  const colorFor = (scope: string): Rgba | null => {
    for (const rule of rules) {
      if (!rule || typeof rule !== "object") continue;
      const { scope: ruleScope, settings } = rule as { scope?: unknown; settings?: unknown };
      const scopes = (
        typeof ruleScope === "string"
          ? ruleScope.split(",")
          : Array.isArray(ruleScope)
            ? ruleScope
            : []
      )
        .filter((x): x is string => typeof x === "string")
        .map((x) => x.trim());
      if (!scopes.includes(scope)) continue;
      const foreground = (settings as { foreground?: unknown } | undefined)?.foreground;
      const c = parseColor(foreground);
      if (c) return blend(c, card);
    }
    return null;
  };
  for (const [token, scopes] of SYNTAX_SCOPES) {
    for (const scope of scopes) {
      const c = colorFor(scope);
      if (c && contrast(c, card) >= MIN_ACCENT) {
        out[token] = toHex(c);
        break;
      }
    }
  }
  return out;
}

/** A theme file's `style`, keeping only the fields that are valid (decision 368). */
function readStyle(value: unknown): ThemeStyle | undefined {
  if (!value || typeof value !== "object") return undefined;
  const style: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    const one = ThemeStyleSchema.safeParse({ [key]: field });
    if (one.success && key in one.data) style[key] = field;
  }
  return Object.keys(style).length > 0 ? (style as ThemeStyle) : undefined;
}

/** CodeForge's own theme file: `{ name, light?, dark?, customCss? }` with token colors. */
function importNativeTheme(text: string, fileName: string): ImportResult {
  if (text.length > MAX_THEME_FILE) return { ok: false, reason: "too-large" };
  let data: {
    name?: unknown;
    light?: unknown;
    dark?: unknown;
    style?: unknown;
    customCss?: unknown;
  };
  try {
    data = parseJsonc(text) as typeof data;
  } catch {
    return { ok: false, reason: "not-json" };
  }
  const read = (value: unknown, base: BaseTokens): ThemeTokens | null => {
    if (!value || typeof value !== "object") return null;
    const out: Record<string, string> = {};
    for (const token of THEME_TOKENS) {
      const c = parseColor((value as Record<string, unknown>)[token]);
      out[token] = c ? toHex(c) : base[token];
    }
    for (const token of THEME_EXTRA_TOKENS) {
      const c = parseColor((value as Record<string, unknown>)[token]);
      if (c) out[token] = toHex(c);
    }
    return out as ThemeTokens;
  };
  const style = readStyle(data.style);
  const light = read(data.light, LIGHT);
  const dark = read(data.dark, DARK);
  if (!light && !dark) return { ok: false, reason: "not-a-theme" };
  const name =
    typeof data.name === "string" && data.name.trim()
      ? data.name.trim().slice(0, 80)
      : fileName.replace(/\.[^.]+$/, "");
  return {
    ok: true,
    imported: {
      theme: {
        id: slug(name),
        name,
        light,
        dark,
        ...(style ? { style } : {}),
        customCss: typeof data.customCss === "string" ? data.customCss.slice(0, 100_000) : "",
        source: "codeforge",
      },
      lowContrast: [],
      fallbacks: [],
    },
  };
}

/** A file in either format: CodeForge's own when it has `light` or `dark`, else VS Code's. */
export function importThemeFile(text: string, fileName: string): ImportResult {
  try {
    const data = parseJsonc(text) as Record<string, unknown> | null;
    if (data && typeof data === "object" && ("light" in data || "dark" in data)) {
      return importNativeTheme(text, fileName);
    }
  } catch {
    // Reported by the importer below.
  }
  return importVsCodeTheme(text, fileName);
}

/**
 * Light and dark files of the same theme become one two-mode theme (10): names that match once
 * "light" and "dark" are taken out.
 */
export function pairThemes(themes: ImportedTheme[]): ImportedTheme[] {
  const family = (name: string) =>
    name
      .toLowerCase()
      .replace(/\b(light|dark)\b/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  const out: ImportedTheme[] = [];
  for (const item of themes) {
    const mate = out.find(
      (o) =>
        family(o.theme.name) === family(item.theme.name) &&
        ((o.theme.light && !o.theme.dark && item.theme.dark && !item.theme.light) ||
          (o.theme.dark && !o.theme.light && item.theme.light && !item.theme.dark)),
    );
    if (!mate) {
      out.push(item);
      continue;
    }
    const name =
      family(mate.theme.name).replace(/\b\w/g, (c) => c.toUpperCase()) || mate.theme.name;
    mate.theme = {
      ...mate.theme,
      id: slug(name),
      name,
      light: mate.theme.light ?? item.theme.light,
      dark: mate.theme.dark ?? item.theme.dark,
    };
    mate.lowContrast = [...mate.lowContrast, ...item.lowContrast];
    mate.fallbacks = [...new Set([...mate.fallbacks, ...item.fallbacks])];
  }
  return out;
}

/** A theme as a CodeForge theme file, which `importThemeFile` reads back (decision 368). */
export function exportTheme(theme: ThemeView): string {
  const { name, light, dark, style, customCss } = theme;
  return `${JSON.stringify({ name, light, dark, ...(style ? { style } : {}), customCss }, null, 2)}\n`;
}
