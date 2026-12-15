import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Clock } from "@codeforge/shared";
import { isInside, isOnThisComputer, PathError } from "./workspace/paths.ts";

const LINK_TTL_MS = 10 * 60_000;
const LARGEST = 20 * 1024 * 1024;
const MOST_LINKS = 2000;

/** The image type a file's first bytes show, or null. A name or an extension proves nothing. */
export function imageTypeOf(head: Buffer): string | null {
  const starts = (bytes: readonly number[]) => bytes.every((byte, i) => head[i] === byte);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  const text = head.toString("latin1", 0, 12);
  if (text.startsWith("GIF87a") || text.startsWith("GIF89a")) return "image/gif";
  if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

async function typeOfFile(file: string): Promise<string | null> {
  const handle = await open(file, "r").catch(() => null);
  if (!handle) return null;
  try {
    const head = Buffer.alloc(12);
    const { bytesRead } = await handle.read(head, 0, 12, 0);
    return imageTypeOf(head.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

const missing = () => new PathError("path_not_found", "That image does not exist.");
const outside = () => new PathError("path_outside_project", "That image is outside the project.");

/**
 * The absolute path a reply's image address names, before anything is opened. A reply is drawn
 * without a click, so a network path is refused here unless it lies in the thread's own folder
 * or a temporary one.
 */
export function imagePath(
  cwd: string,
  requested: string,
  tempDirs: readonly string[],
  platform: NodeJS.Platform = process.platform,
): string {
  if (requested.includes("\0")) throw missing();
  const windows = platform === "win32";
  let named = requested;
  if (/^file:/i.test(named)) {
    try {
      named = fileURLToPath(named, { windows });
    } catch {
      throw missing();
    }
  } else if (/^[a-z][a-z0-9+.-]+:\/\//i.test(named)) {
    throw missing();
  }
  const full = (windows ? path.win32 : path.posix).resolve(cwd, named);
  if (
    !isOnThisComputer(full, platform) &&
    ![cwd, ...tempDirs].some((dir) => isInside(dir, full, platform))
  ) {
    throw outside();
  }
  return full;
}

interface Link {
  path: string;
  exp: number;
}

export interface ReplyImages {
  /**
   * A short-lived address for an image file a reply names: a path in the thread's folder (or
   * relative to it), in a temporary folder, or a `file:` URL of either. Throws a `PathError`
   * for anything else.
   */
  link(cwd: string, requested: string): Promise<string>;
  /** The file behind a link, checked again: it may have changed since the link was made. */
  open(token: string): Promise<{ path: string; type: string; size: number } | null>;
  serve(token: string, res: ServerResponse): Promise<boolean>;
}

/**
 * Lets the client show an image an agent made and named in its reply (decision 237). Only real
 * image files are served, only from the thread's own folder or the system's temporary folders,
 * and only through a random address that lasts ten minutes.
 */
export function createReplyImages(deps: {
  clock: Clock;
  /** Where agents save screenshots and scratch files; the system's own by default. */
  tempDirs?: readonly string[];
}): ReplyImages {
  const tempDirs = deps.tempDirs ?? [tmpdir(), ...(process.platform === "win32" ? [] : ["/tmp"])];
  const links = new Map<string, Link>();
  const tokens = new Map<string, string>();

  const forget = (token: string) => {
    const link = links.get(token);
    if (link && tokens.get(link.path) === token) tokens.delete(link.path);
    links.delete(token);
  };
  const prune = () => {
    const now = deps.clock.now();
    for (const [token, link] of links) {
      if (link.exp < now || links.size > MOST_LINKS) forget(token);
    }
  };

  return {
    async link(cwd, requested) {
      const real = await realpath(imagePath(cwd, requested, tempDirs)).catch(() => {
        throw missing();
      });
      const roots = await Promise.all(
        [cwd, ...tempDirs].map((dir) => realpath(dir).catch(() => null)),
      );
      if (!roots.some((dir) => dir !== null && isInside(dir, real))) {
        throw outside();
      }
      const info = await stat(real).catch(() => null);
      if (!info?.isFile()) throw missing();
      if (info.size > LARGEST) throw new PathError("file_too_large", "That image is too large.");
      if ((await typeOfFile(real)) === null) {
        throw new PathError("attachment_type_unsupported", "That file is not an image.");
      }
      prune();
      const now = deps.clock.now();
      const known = tokens.get(real);
      const kept = known ? links.get(known) : undefined;
      // One address per file while it lasts, so the browser's cache answers a second showing.
      if (known && kept && kept.exp - now > LINK_TTL_MS / 2) return `/api/reply-images/${known}`;
      const token = randomBytes(18).toString("base64url");
      links.set(token, { path: real, exp: now + LINK_TTL_MS });
      tokens.set(real, token);
      return `/api/reply-images/${token}`;
    },

    async open(token) {
      const link = links.get(token);
      if (!link) return null;
      if (link.exp < deps.clock.now()) {
        forget(token);
        return null;
      }
      // The path was real when linked; a link swapped in since then is not followed.
      const real = await realpath(link.path).catch(() => null);
      if (real !== link.path) return null;
      const info = await stat(real).catch(() => null);
      if (!info?.isFile() || info.size > LARGEST) return null;
      const type = await typeOfFile(real);
      return type ? { path: real, type, size: info.size } : null;
    },

    async serve(token, res) {
      const file = await this.open(token);
      if (!file) return false;
      res.writeHead(200, {
        "content-type": file.type,
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=300",
        "content-disposition": "inline",
        // Never a page: opened on its own it can run nothing and load nothing.
        "content-security-policy": "default-src 'none'; sandbox",
      });
      await new Promise<void>((resolve) => {
        createReadStream(file.path)
          .on("close", resolve)
          .on("error", () => {
            res.destroy();
            resolve();
          })
          .pipe(res);
      });
      return true;
    },
  };
}
