import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  BUILTIN_THEME_IDS,
  THEME_FONTS_MAX,
  type ThemeFont,
  ThemeView,
} from "@codeforge/contracts";
import { z } from "zod/mini";
import { THEME_FONT_LARGEST, type ThemeFonts } from "./themeFonts.ts";

/**
 * Theme files larger than this are refused (10, themes). It leaves room for fonts carried in the
 * file as base64 (decision 371); without them a theme is a few dozen KB.
 */
export const THEME_FILE_LIMIT = 12 * 1024 * 1024;
/** All of a theme's font files together. */
const THEME_FONTS_LARGEST = 8 * 1024 * 1024;

/**
 * A font as a theme file gives it (decision 371): its family, and its bytes in one of three ways:
 * `data` (base64), `path` (a file on the server's computer), or `file` (a file beside the theme
 * in the themes folder, or one CodeForge already keeps).
 */
const RawFont = z.object({
  family: z.string().check(z.regex(/^[A-Za-z0-9][\w -]{0,59}$/)),
  weight: z.optional(z.string().check(z.regex(/^[1-9]00( [1-9]00)?$/))),
  style: z.optional(z.enum(["normal", "italic"])),
  file: z.optional(z.string().check(z.maxLength(200))),
  path: z.optional(z.string().check(z.maxLength(1000))),
  data: z.optional(z.string()),
});
type RawFont = z.infer<typeof RawFont>;
const RawFonts = z.array(RawFont).check(z.maxLength(THEME_FONTS_MAX));

/** An id made from a theme's name; a built-in theme's name gets `-custom` (decision 368). */
function themeIdOf(name: string): string {
  const id =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "theme";
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id) ? `${id}-custom` : id;
}

/**
 * A theme written by an agent or another app, in CodeForge's own format: `{ name, light?, dark?,
 * style?, customCss? }` (decisions 368, 369). The theme, or what is wrong with it in words an
 * agent can act on.
 */
export function parseThemeFile(
  input: string | Record<string, unknown>,
): { ok: true; theme: ThemeView; fonts: RawFont[] } | { ok: false; problem: string } {
  let data: Record<string, unknown>;
  if (typeof input === "string") {
    if (input.length > THEME_FILE_LIMIT) return { ok: false, problem: "The file is over 12 MB." };
    try {
      data = JSON.parse(input) as Record<string, unknown>;
    } catch {
      return { ok: false, problem: "That is not valid JSON." };
    }
  } else {
    data = input;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, problem: "A theme is one JSON object." };
  }
  let fonts: RawFont[] = [];
  if (data.fonts !== undefined) {
    const raw = RawFonts.safeParse(data.fonts);
    if (!raw.success) {
      const issue = raw.error.issues[0];
      return {
        ok: false,
        problem: `fonts.${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not valid"}`,
      };
    }
    fonts = raw.data;
    const unclear = fonts.findIndex((f) => [f.file, f.path, f.data].filter(Boolean).length !== 1);
    if (unclear >= 0) {
      return { ok: false, problem: `fonts.${unclear}: give exactly one of file, path or data.` };
    }
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const parsed = ThemeView.safeParse({
    id: themeIdOf(name),
    name,
    light: data.light ?? null,
    dark: data.dark ?? null,
    ...(data.style === undefined ? {} : { style: data.style }),
    ...(data.shader === undefined ? {} : { shader: data.shader }),
    customCss: typeof data.customCss === "string" ? data.customCss : "",
    source: "codeforge",
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      problem: `${issue?.path.join(".") || "theme"}: ${issue?.message ?? "not valid"}`,
    };
  }
  if (!parsed.data.light && !parsed.data.dark) {
    return { ok: false, problem: "A theme needs colors for light or dark mode." };
  }
  return { ok: true, theme: parsed.data, fonts };
}

/**
 * Keeps the fonts a theme file carries and gives the theme's list of them (decision 371), or
 * what is wrong in words an agent can act on. `folder` is where a `file` beside the theme is
 * looked for.
 */
async function keepThemeFonts(
  fonts: readonly RawFont[],
  deps: { store: ThemeFonts; folder?: string },
): Promise<{ ok: true; fonts: ThemeFont[] } | { ok: false; problem: string }> {
  const kept: ThemeFont[] = [];
  let total = 0;
  for (const [index, font] of fonts.entries()) {
    const where = `fonts.${index}`;
    let bytes: Buffer | null = null;
    let file: string | null = null;
    if (font.data !== undefined) {
      const base64 = font.data.replace(/^data:[^,]*;base64,/, "");
      if (base64.length > (THEME_FONT_LARGEST * 4) / 3 + 4) {
        return { ok: false, problem: `${where}: the font file is over 2 MB.` };
      }
      bytes = Buffer.from(base64, "base64");
    } else if (font.path !== undefined) {
      if (!path.isAbsolute(font.path)) {
        return { ok: false, problem: `${where}: path must be absolute.` };
      }
      bytes = await readSmall(font.path);
      if (!bytes) return { ok: false, problem: `${where}: no font file under 2 MB at that path.` };
    } else if (font.file !== undefined) {
      if (await deps.store.has(font.file)) file = font.file;
      else if (deps.folder && /^[\w .-]+$/.test(font.file) && !font.file.startsWith(".")) {
        bytes = await readSmall(path.join(deps.folder, font.file));
        if (!bytes)
          return { ok: false, problem: `${where}: no font file "${font.file}" beside the theme.` };
      } else {
        return { ok: false, problem: `${where}: no such font file; give path or data instead.` };
      }
    }
    if (bytes) {
      total += bytes.length;
      if (total > THEME_FONTS_LARGEST) {
        return { ok: false, problem: "The theme's fonts are over 8 MB together." };
      }
      const saved = await deps.store.save(bytes);
      if ("problem" in saved) return { ok: false, problem: `${where}: ${saved.problem}.` };
      file = saved.file;
    }
    if (!file) return { ok: false, problem: `${where}: give exactly one of file, path or data.` };
    kept.push({
      family: font.family,
      ...(font.weight ? { weight: font.weight } : {}),
      ...(font.style ? { style: font.style } : {}),
      file,
    });
  }
  return { ok: true, fonts: kept };
}

/**
 * A theme file read whole: checked, its fonts kept, ready to install (decisions 368, 371).
 */
export async function readThemeFile(
  input: string | Record<string, unknown>,
  deps: { store: ThemeFonts; folder?: string },
): Promise<{ ok: true; theme: ThemeView } | { ok: false; problem: string }> {
  const parsed = parseThemeFile(input);
  if (!parsed.ok) return parsed;
  if (parsed.fonts.length === 0) return { ok: true, theme: parsed.theme };
  const fonts = await keepThemeFonts(parsed.fonts, deps);
  if (!fonts.ok) return fonts;
  return { ok: true, theme: { ...parsed.theme, fonts: fonts.fonts } };
}

async function readSmall(file: string): Promise<Buffer | null> {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || info.size > THEME_FONT_LARGEST) return null;
  return readFile(file).catch(() => null);
}
