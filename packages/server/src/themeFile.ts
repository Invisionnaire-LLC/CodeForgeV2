import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  BUILTIN_THEME_IDS,
  THEME_FONTS_MAX,
  THEME_IMAGES_MAX,
  type ThemeFont,
  type ThemeImage,
  ThemeView,
} from "@codeforge/contracts";
import { z } from "zod/mini";
import {
  THEME_FONT_LARGEST,
  THEME_IMAGE_LARGEST,
  type ThemeFonts,
  type ThemeImages,
} from "./themeFonts.ts";

/**
 * Theme files larger than this are refused (10, themes). It leaves room for fonts and images
 * carried in the file as base64 (decisions 371, 375); without them a theme is a few dozen KB.
 */
export const THEME_FILE_LIMIT = 40 * 1024 * 1024;
/** All of a theme's font files together. */
const THEME_FONTS_LARGEST = 8 * 1024 * 1024;
/** All of a theme's images together (decision 375). */
const THEME_IMAGES_LARGEST = 16 * 1024 * 1024;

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

/** An image as a theme file gives it (decision 375): its name, and its bytes as a font's are. */
const RawImage = z.object({
  name: z.string().check(z.regex(/^[a-z][a-z0-9-]{0,39}$/)),
  file: z.optional(z.string().check(z.maxLength(200))),
  path: z.optional(z.string().check(z.maxLength(1000))),
  data: z.optional(z.string()),
});
type RawImage = z.infer<typeof RawImage>;
const RawImages = z.array(RawImage).check(z.maxLength(THEME_IMAGES_MAX));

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
):
  | { ok: true; theme: ThemeView; fonts: RawFont[]; images: RawImage[] }
  | { ok: false; problem: string } {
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
  let images: RawImage[] = [];
  if (data.images !== undefined) {
    const raw = RawImages.safeParse(data.images);
    if (!raw.success) {
      const issue = raw.error.issues[0];
      return {
        ok: false,
        problem: `images.${issue?.path.join(".") ?? ""}: ${issue?.message ?? "not valid"}`,
      };
    }
    images = raw.data;
    const unclear = images.findIndex((i) => [i.file, i.path, i.data].filter(Boolean).length !== 1);
    if (unclear >= 0) {
      return { ok: false, problem: `images.${unclear}: give exactly one of file, path or data.` };
    }
    const names = images.map((i) => i.name);
    const twice = names.find((n, i) => names.indexOf(n) !== i);
    if (twice) return { ok: false, problem: `images: two are named "${twice}".` };
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const parsed = ThemeView.safeParse({
    id: themeIdOf(name),
    name,
    light: data.light ?? null,
    dark: data.dark ?? null,
    ...(data.style === undefined ? {} : { style: data.style }),
    ...(data.shader === undefined ? {} : { shader: data.shader }),
    ...(data.particles === undefined ? {} : { particles: data.particles }),
    ...(data.preview === undefined ? {} : { preview: data.preview }),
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
  // A particle drawn as an image names one the theme carries (decision 379).
  const carried = new Set(images.map((i) => i.name));
  const unknown = (parsed.data.particles ?? []).findIndex(
    (p) => p.image !== undefined && !carried.has(p.image),
  );
  if (unknown >= 0) {
    return {
      ok: false,
      problem: `particles.${unknown}.image: the theme carries no image named "${parsed.data.particles?.[unknown]?.image}".`,
    };
  }
  // So does its preview (decision 382).
  if (parsed.data.preview !== undefined && !carried.has(parsed.data.preview)) {
    return {
      ok: false,
      problem: `preview: the theme carries no image named "${parsed.data.preview}".`,
    };
  }
  return { ok: true, theme: parsed.data, fonts, images };
}

/** Where a theme's carried files are kept, and how large they may be. */
interface Carry {
  what: "font" | "image";
  store: ThemeFonts;
  largest: number;
  total: number;
  words: { large: string; total: string };
}

/**
 * The bytes of one carried file (a font or an image): kept already (its stored name), or read
 * from `data`, an absolute `path`, or a `file` beside the theme. Its stored name, or what is wrong.
 */
async function keepOne(
  item: { file?: string | undefined; path?: string | undefined; data?: string | undefined },
  where: string,
  carry: Carry,
  folder: string | undefined,
  sum: { bytes: number },
): Promise<{ file: string } | { problem: string }> {
  let bytes: Buffer | null = null;
  if (item.data !== undefined) {
    const base64 = item.data.replace(/^data:[^,]*;base64,/, "");
    if (base64.length > (carry.largest * 4) / 3 + 4) {
      return { problem: `${where}: ${carry.words.large}.` };
    }
    bytes = Buffer.from(base64, "base64");
  } else if (item.path !== undefined) {
    if (!path.isAbsolute(item.path)) return { problem: `${where}: path must be absolute.` };
    bytes = await readSmall(item.path, carry.largest);
    if (!bytes) return { problem: `${where}: no ${carry.what} file small enough at that path.` };
  } else if (item.file !== undefined) {
    if (await carry.store.has(item.file)) return { file: item.file };
    if (folder && /^[\w .-]+$/.test(item.file) && !item.file.startsWith(".")) {
      bytes = await readSmall(path.join(folder, item.file), carry.largest);
      if (!bytes)
        return { problem: `${where}: no ${carry.what} file "${item.file}" beside the theme.` };
    } else {
      return { problem: `${where}: no such ${carry.what} file; give path or data instead.` };
    }
  }
  if (!bytes) return { problem: `${where}: give exactly one of file, path or data.` };
  sum.bytes += bytes.length;
  if (sum.bytes > carry.total) return { problem: carry.words.total };
  const saved = await carry.store.save(bytes);
  return "problem" in saved ? { problem: `${where}: ${saved.problem}.` } : saved;
}

/**
 * Keeps the fonts a theme file carries and gives the theme's list of them (decision 371), or
 * what is wrong in words an agent can act on. `folder` is where a `file` beside the theme is
 * looked for.
 */
async function keepThemeFonts(
  fonts: readonly RawFont[],
  deps: { store: ThemeFonts; folder?: string | undefined },
): Promise<{ ok: true; fonts: ThemeFont[] } | { ok: false; problem: string }> {
  const carry: Carry = {
    what: "font",
    store: deps.store,
    largest: THEME_FONT_LARGEST,
    total: THEME_FONTS_LARGEST,
    words: {
      large: "the font file is over 2 MB",
      total: "The theme's fonts are over 8 MB together.",
    },
  };
  const kept: ThemeFont[] = [];
  const sum = { bytes: 0 };
  for (const [index, font] of fonts.entries()) {
    const saved = await keepOne(font, `fonts.${index}`, carry, deps.folder, sum);
    if ("problem" in saved) return { ok: false, problem: saved.problem };
    kept.push({
      family: font.family,
      ...(font.weight ? { weight: font.weight } : {}),
      ...(font.style ? { style: font.style } : {}),
      file: saved.file,
    });
  }
  return { ok: true, fonts: kept };
}

/** Keeps the images a theme file carries (decision 375), as its fonts are kept. */
async function keepThemeImages(
  images: readonly RawImage[],
  deps: { store: ThemeImages; folder?: string | undefined },
): Promise<{ ok: true; images: ThemeImage[] } | { ok: false; problem: string }> {
  const carry: Carry = {
    what: "image",
    store: deps.store,
    largest: THEME_IMAGE_LARGEST,
    total: THEME_IMAGES_LARGEST,
    words: {
      large: "the image is over 4 MB",
      total: "The theme's images are over 16 MB together.",
    },
  };
  const kept: ThemeImage[] = [];
  const sum = { bytes: 0 };
  for (const [index, image] of images.entries()) {
    const saved = await keepOne(image, `images.${index}`, carry, deps.folder, sum);
    if ("problem" in saved) return { ok: false, problem: saved.problem };
    kept.push({ name: image.name, file: saved.file });
  }
  return { ok: true, images: kept };
}

/**
 * A theme file read whole: checked, its fonts kept, ready to install (decisions 368, 371).
 */
export async function readThemeFile(
  input: string | Record<string, unknown>,
  deps: { store: ThemeFonts; images?: ThemeImages; folder?: string },
): Promise<{ ok: true; theme: ThemeView } | { ok: false; problem: string }> {
  const parsed = parseThemeFile(input);
  if (!parsed.ok) return parsed;
  let theme = parsed.theme;
  if (parsed.fonts.length > 0) {
    const fonts = await keepThemeFonts(parsed.fonts, deps);
    if (!fonts.ok) return fonts;
    theme = { ...theme, fonts: fonts.fonts };
  }
  if (parsed.images.length > 0) {
    if (!deps.images) return { ok: false, problem: "This server can't keep a theme's images." };
    const images = await keepThemeImages(parsed.images, {
      store: deps.images,
      folder: deps.folder,
    });
    if (!images.ok) return images;
    theme = { ...theme, images: images.images };
  }
  return { ok: true, theme };
}

async function readSmall(file: string, largest: number): Promise<Buffer | null> {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || info.size > largest) return null;
  return readFile(file).catch(() => null);
}
