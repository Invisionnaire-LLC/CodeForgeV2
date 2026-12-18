import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";

/** One font file may be this large; a whole family of them fits in a few. */
export const THEME_FONT_LARGEST = 2 * 1024 * 1024;
const NAME = /^[0-9a-f]{64}\.(woff2|woff|ttf|otf)$/;
const TYPES: Readonly<Record<string, string>> = {
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};

/** The kind of font file these bytes start, from its signature; null when it is not one. */
function fontKindOf(head: Uint8Array): "woff2" | "woff" | "ttf" | "otf" | null {
  const tag = String.fromCharCode(...head.subarray(0, 4));
  if (tag === "wOF2") return "woff2";
  if (tag === "wOFF") return "woff";
  if (tag === "OTTO") return "otf";
  if (tag === "true" || (head[0] === 0 && head[1] === 1 && head[2] === 0 && head[3] === 0)) {
    return "ttf";
  }
  return null;
}

export interface ThemeFonts {
  /** Keeps a font file, or says why not; its name is the SHA-256 of its bytes. */
  save(bytes: Buffer): Promise<{ file: string } | { problem: string }>;
  has(file: string): Promise<boolean>;
  read(file: string): Promise<Buffer | null>;
  serve(file: string, res: ServerResponse): Promise<boolean>;
  /** Deletes the files no installed theme uses. */
  prune(used: ReadonlySet<string>): Promise<void>;
}

/**
 * The fonts themes carry (decision 371), in the data folder's `theme-fonts`. Only real WOFF2,
 * WOFF, TrueType and OpenType files are kept, by their signature; the app loads them from the
 * same origin, so its content policy stays `font-src 'self'`.
 */
export function createThemeFonts(deps: { dataDir: string }): ThemeFonts {
  const dir = path.join(deps.dataDir, "theme-fonts");
  const open = async (file: string) => {
    const ext = NAME.exec(file)?.[1];
    if (!ext) return null;
    const full = path.join(dir, file);
    const info = await stat(full).catch(() => null);
    if (!info?.isFile() || info.size > THEME_FONT_LARGEST) return null;
    return { path: full, type: TYPES[ext] ?? "application/octet-stream" };
  };
  return {
    async save(bytes) {
      if (bytes.length > THEME_FONT_LARGEST) return { problem: "a font file is over 2 MB" };
      const kind = fontKindOf(bytes.subarray(0, 4));
      if (!kind) return { problem: "a font is not a WOFF2, WOFF, TTF or OTF file" };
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
