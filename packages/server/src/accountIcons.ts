import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";
import { imageTypeOf } from "./replyImages.ts";

/** The browser sends 64 × 64; this leaves room for a GIF or an unshrunk upload. */
export const ACCOUNT_ICON_LARGEST = 256 * 1024;
const NAME = /^[0-9a-f]{64}\.(png|jpg|webp|gif)$/;
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const TYPES = Object.fromEntries(Object.entries(EXTENSIONS).map(([type, ext]) => [ext, type]));

export interface AccountIcons {
  /** Stores an image an admin chose for an account, or says why not. */
  save(
    bytes: Buffer,
  ): Promise<{ file: string } | { code: "payload_too_large" | "attachment_type_unsupported" }>;
  open(file: string): Promise<{ path: string; type: string } | null>;
  serve(file: string, res: ServerResponse): Promise<boolean>;
  /** Deletes the stored images no account uses any more. */
  prune(used: ReadonlySet<string>): Promise<void>;
}

/**
 * The images accounts wear on their logo (decision 251), kept in the data folder's
 * `account-icons`. A file is named by the SHA-256 of its bytes, so its address is known only to
 * whoever has the image, and the same picture is stored once. Only real PNG, JPEG, WebP and GIF
 * files are kept, never SVG.
 */
export function createAccountIcons(deps: { dataDir: string }): AccountIcons {
  const dir = path.join(deps.dataDir, "account-icons");
  return {
    async save(bytes) {
      if (bytes.length > ACCOUNT_ICON_LARGEST) return { code: "payload_too_large" };
      const type = imageTypeOf(bytes.subarray(0, 12));
      const ext = type ? EXTENSIONS[type] : undefined;
      if (!ext) return { code: "attachment_type_unsupported" };
      const file = `${createHash("sha256").update(bytes).digest("hex")}.${ext}`;
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, file), bytes, { flag: "w" });
      return { file };
    },
    async open(file) {
      const ext = NAME.exec(file)?.[1];
      if (!ext) return null;
      const full = path.join(dir, file);
      const info = await stat(full).catch(() => null);
      if (!info?.isFile() || info.size > ACCOUNT_ICON_LARGEST) return null;
      return { path: full, type: TYPES[ext] ?? "application/octet-stream" };
    },
    async serve(file, res) {
      const found = await this.open(file);
      if (!found) return false;
      res.writeHead(200, {
        "content-type": found.type,
        "x-content-type-options": "nosniff",
        // The name is the content: it never changes.
        "cache-control": "private, max-age=31536000, immutable",
        "content-disposition": "inline",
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
