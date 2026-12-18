import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";

/** One font file may be this large; a whole family of them fits in a few. */
export const THEME_FONT_LARGEST = 2 * 1024 * 1024;
/** One image a theme carries may be this large (decision 375). */
export const THEME_IMAGE_LARGEST = 4 * 1024 * 1024;

/** The kinds of file a store keeps: extension, content type and the signature that proves it. */
type Kinds = Readonly<Record<string, { type: string; is(head: Uint8Array): boolean }>>;

const ascii = (head: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...head.subarray(from, to));

const FONT_KINDS: Kinds = {
  woff2: { type: "font/woff2", is: (h) => ascii(h, 0, 4) === "wOF2" },
  woff: { type: "font/woff", is: (h) => ascii(h, 0, 4) === "wOFF" },
  otf: { type: "font/otf", is: (h) => ascii(h, 0, 4) === "OTTO" },
  ttf: {
    type: "font/ttf",
    is: (h) => ascii(h, 0, 4) === "true" || (h[0] === 0 && h[1] === 1 && h[2] === 0 && h[3] === 0),
  },
};

const IMAGE_KINDS: Kinds = {
  png: { type: "image/png", is: (h) => h[0] === 0x89 && ascii(h, 1, 4) === "PNG" },
  jpg: { type: "image/jpeg", is: (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff },
  gif: { type: "image/gif", is: (h) => ascii(h, 0, 4) === "GIF8" },
  webp: { type: "image/webp", is: (h) => ascii(h, 0, 4) === "RIFF" && ascii(h, 8, 12) === "WEBP" },
  avif: {
    type: "image/avif",
    is: (h) => ascii(h, 4, 8) === "ftyp" && /^avi[fs]$/.test(ascii(h, 8, 12)),
  },
};

export interface ThemeFonts {
  /** Keeps a file, or says why not; its name is the SHA-256 of its bytes. */
  save(bytes: Buffer): Promise<{ file: string } | { problem: string }>;
  has(file: string): Promise<boolean>;
  read(file: string): Promise<Buffer | null>;
  serve(file: string, res: ServerResponse): Promise<boolean>;
  /** Deletes the files no installed theme uses. */
  prune(used: ReadonlySet<string>): Promise<void>;
}
/** The images themes carry (decision 375): kept and served as fonts are. */
export type ThemeImages = ThemeFonts;

/**
 * The fonts themes carry (decision 371), in the data folder's `theme-fonts`. Only real WOFF2,
 * WOFF, TrueType and OpenType files are kept, by their signature; the app loads them from the
 * same origin, so its content policy stays `font-src 'self'`.
 */
export function createThemeFonts(deps: { dataDir: string }): ThemeFonts {
  return createStore(path.join(deps.dataDir, "theme-fonts"), FONT_KINDS, THEME_FONT_LARGEST, {
    large: "a font file is over 2 MB",
    kind: "a font is not a WOFF2, WOFF, TTF or OTF file",
  });
}

/**
 * The images themes carry (decision 375), in the data folder's `theme-images`. Only real PNG,
 * JPEG, GIF, WebP and AVIF files are kept, by their signature (no SVG: it can hold script); the
 * app loads them from the same origin, under its `img-src 'self'`.
 */
export function createThemeImages(deps: { dataDir: string }): ThemeImages {
  return createStore(path.join(deps.dataDir, "theme-images"), IMAGE_KINDS, THEME_IMAGE_LARGEST, {
    large: "an image is over 4 MB",
    kind: "an image is not a PNG, JPEG, GIF, WebP or AVIF file",
  });
}

function createStore(
  dir: string,
  kinds: Kinds,
  largest: number,
  problems: { large: string; kind: string },
): ThemeFonts {
  const NAME = new RegExp(`^[0-9a-f]{64}\\.(${Object.keys(kinds).join("|")})$`);
  const open = async (file: string) => {
    const ext = NAME.exec(file)?.[1];
    if (!ext) return null;
    const full = path.join(dir, file);
    const info = await stat(full).catch(() => null);
    if (!info?.isFile() || info.size > largest) return null;
    return { path: full, type: kinds[ext]?.type ?? "application/octet-stream" };
  };
  return {
    async save(bytes) {
      if (bytes.length > largest) return { problem: problems.large };
      const head = bytes.subarray(0, 12);
      const kind = Object.keys(kinds).find((ext) => kinds[ext]?.is(head));
      if (!kind) return { problem: problems.kind };
      const file = `${createHash("sha256").update(bytes).digest("hex")}.${kind}`;
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, file), bytes);
      return { file };
    },
    async has(file) {
      return (await open(file)) !== null;
    },
    async read(file) {
      const found = await open(file);
      return found ? readFile(found.path) : null;
    },
    async serve(file, res) {
      const found = await open(file);
      if (!found) return false;
      res.writeHead(200, {
        "content-type": found.type,
        "x-content-type-options": "nosniff",
        // The name is the content: it never changes.
        "cache-control": "private, max-age=31536000, immutable",
        "content-security-policy": "default-src 'none'; sandbox",
      });
      await new Promise<void>((resolve) => {
        createReadStream(found.path)
          .on("close", resolve)
          .on("error", () => {
            res.destroy();
            resolve();
          })
          .pipe(res);
      });
      return true;
    },
    async prune(used) {
      const names = await readdir(dir).catch(() => [] as string[]);
      await Promise.all(
        names
          .filter((name) => NAME.test(name) && !used.has(name))
          .map((name) => rm(path.join(dir, name), { force: true })),
      );
    },
  };
}
