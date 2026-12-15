import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import {
  closeSync,
  constants,
  createReadStream,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { KeptImageName, keptImages } from "@codeforge/contracts";
import type { KeepImage } from "@codeforge/core";
import type { Clock, Logger } from "@codeforge/shared";
import { imageTypeOf } from "./replyImages.ts";
import { isOnThisComputer } from "./workspace/paths.ts";

const URL_TTL_MS = 10 * 60_000;
const UNUSED_TTL_MS = 24 * 60 * 60_000;
const LARGEST = 20 * 1024 * 1024;

const EXTENSION: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};
const TYPE: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(EXTENSION).map(([type, ext]) => [ext, type]),
);

/**
 * The absolute path a path or a `file:` URL names, or null. On Windows only one on a drive or in
 * WSL: opening a network path signs this user in to whatever host an agent named.
 */
export function fileNamed(
  named: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const windows = platform === "win32";
  const api = windows ? path.win32 : path.posix;
  let file = named;
  if (/^file:/i.test(named)) {
    try {
      file = fileURLToPath(named, { windows });
    } catch {
      return null;
    }
  }
  if (!api.isAbsolute(file) || file.includes("\0")) return null;
  const full = api.normalize(file);
  return isOnThisComputer(full, platform) ? full : null;
}

/** A regular file's bytes, up to the limit. Opened without waiting, so a pipe cannot hold it. */
function readImageFile(file: string): Buffer | null {
  const handle = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const info = fstatSync(handle);
    return info.isFile() && info.size <= LARGEST ? readFileSync(handle) : null;
  } finally {
    closeSync(handle);
  }
}

export interface AgentImages {
  /**
   * Copies an image the provider reported and gives the copy's name; null when it is not a PNG,
   * JPEG, GIF or WebP of at most 20 MB. It reads and writes at once, not later: an agent often
   * draws its next screenshot over the last one, and the item waits for the name.
   */
  keep: KeepImage;
  /** The latest copy of this file that one of the thread's items lists, or null. */
  keptFrom(threadId: string, named: string): string | null;
  /** A short-lived address for an `<img>`; null when it is not kept. */
  signedUrl(image: string): string | null;
  serve(image: string, query: URLSearchParams, res: ServerResponse): Promise<boolean>;
  /** Maintenance: copies no thread still lists, a day after they were last reported. */
  sweep(): Promise<number>;
}

/**
 * The server's own copies of the images agents looked at, made or got from a tool (decision 329),
 * in `<data>/images` by content hash. Only what a provider reports is copied; a client can ask
 * for a copy by name and never for a file.
 */
export function createAgentImages(deps: {
  db: DatabaseSync;
  dataDir: string;
  clock: Clock;
  logger: Logger;
}): AgentImages {
  const root = path.join(deps.dataDir, "images");
  const secret = randomBytes(32);
  const fileOf = (image: string) => path.join(root, image);
  const known = (image: string) =>
    KeptImageName.safeParse(image).success && existsSync(fileOf(image));
  const sign = (image: string, exp: number) =>
    createHmac("sha256", secret).update(`${image}:${exp}`).digest("base64url");
  const listed = (payload: unknown) => {
    try {
      return keptImages(JSON.parse(String(payload)));
    } catch {
      return [];
    }
  };

  return {
    keep(source) {
      try {
        let bytes: Buffer | null;
        if ("path" in source) {
          const file = fileNamed(source.path);
          bytes = file ? readImageFile(file) : null;
        } else {
          bytes =
            source.base64.length <= (LARGEST * 4) / 3 + 4
              ? Buffer.from(source.base64, "base64")
              : null;
        }
        const type = bytes ? imageTypeOf(bytes.subarray(0, 12)) : null;
        if (!bytes || !type) return null;
        const image = `${createHash("sha256").update(bytes).digest("hex")}.${EXTENSION[type]}`;
        if (existsSync(fileOf(image))) {
          // Reported again: the sweep counts its day from now.
          const now = new Date(deps.clock.now());
          utimesSync(fileOf(image), now, now);
          return image;
        }
        mkdirSync(root, { recursive: true });
        const temp = path.join(root, `${randomBytes(8).toString("hex")}.tmp`);
        writeFileSync(temp, bytes);
        renameSync(temp, fileOf(image));
        return image;
      } catch (error) {
        // Gone, unreadable, or no room for the copy: the item names the image without showing it.
        deps.logger.debug("agent image not kept", { error });
        return null;
      }
    },

    keptFrom(threadId, named) {
      const file = fileNamed(named);
      if (!file) return null;
      const rows = deps.db
        .prepare(
          `SELECT i.payload FROM items i JOIN threads t ON t.id = i.thread_id
           WHERE i.thread_id = ? AND t.deleted_at IS NULL AND i.kind = 'tool-call'
           AND i.payload LIKE '%"images":%' ORDER BY i.sequence DESC`,
        )
        .all(threadId);
      for (const row of rows) {
        for (const kept of listed(row.payload)) {
          if (kept.path && fileNamed(kept.path) === file) return kept.image;
        }
      }
      return null;
    },

    signedUrl(image) {
      if (!known(image)) return null;
      const exp = deps.clock.now() + URL_TTL_MS;
      return `/api/agent-images/${image}?exp=${exp}&sig=${sign(image, exp)}`;
    },

    async serve(image, query, res) {
      const exp = Number(query.get("exp") ?? 0);
      if (!known(image) || !(exp >= deps.clock.now())) return false;
      const expected = Buffer.from(sign(image, exp));
      const given = Buffer.from(query.get("sig") ?? "");
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
      res.writeHead(200, {
        "content-type": TYPE[path.extname(image).slice(1)] ?? "application/octet-stream",
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=600",
        "content-disposition": "inline",
        // Never a page: opened on its own it can run nothing and load nothing.
        "content-security-policy": "default-src 'none'; sandbox",
      });
      await new Promise<void>((resolve) => {
        createReadStream(fileOf(image))
          .on("close", resolve)
          .on("error", () => {
            res.destroy();
            resolve();
          })
          .pipe(res);
      });
      return true;
    },

    async sweep() {
      const names = await readdir(root).catch(() => [] as string[]);
      if (names.length === 0) return 0;
      const shown = new Set<string>();
      const rows = deps.db
        .prepare(
          `SELECT i.payload FROM items i JOIN threads t ON t.id = i.thread_id
           WHERE t.deleted_at IS NULL AND i.kind = 'tool-call'
           AND i.payload LIKE '%"images":%'`,
        )
        .iterate();
      for (const row of rows) for (const kept of listed(row.payload)) shown.add(kept.image);
      const cutoff = deps.clock.now() - UNUSED_TTL_MS;
      let removed = 0;
      for (const name of names) {
        if (shown.has(name)) continue;
        const file = path.join(root, name);
        const info = await stat(file).catch(() => null);
        // A copy is written before its item is recorded, so a new file is left alone.
        if (!info || info.mtimeMs > cutoff) continue;
        await rm(file, { force: true });
        removed += 1;
      }
      if (removed > 0) deps.logger.info("agent images swept", { removed });
      return removed;
    },
  };
}
