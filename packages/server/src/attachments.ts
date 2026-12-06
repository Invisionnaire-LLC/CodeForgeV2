import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { ATTACHMENT_LIMITS, type AttachmentRef, attachmentProblem } from "@codeforge/contracts";
import type { Clock, IdGenerator, Logger } from "@codeforge/shared";
import { AuthError } from "./auth/auth.ts";

const URL_TTL_MS = 10 * 60_000;
const UNUSED_TTL_MS = 24 * 60 * 60_000;

export interface Attachments {
  /** Streams an upload into the data directory, enforcing limits while it streams (08). */
  upload(
    req: IncomingMessage,
    input: { name: string; mime: string; deviceId: string },
  ): Promise<AttachmentRef>;
  /** A short-lived URL bound to this one file's content, for `<img>` (08). */
  signedUrl(id: string): string | null;
  serve(id: string, query: URLSearchParams, res: ServerResponse): Promise<boolean>;
  /** Maintenance: attachments no message uses after a day, and files nothing refers to. */
  sweep(): Promise<number>;
}

/**
 * Uploaded files live in `<data>/attachments`, stored by content hash: a file is written once,
 * however many uploads share it, and never into a project (05 rule 12).
 */
export function createAttachments(deps: {
  db: DatabaseSync;
  dataDir: string;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
}): Attachments {
  const root = path.join(deps.dataDir, "attachments");
  const secret = randomBytes(32);
  const sign = (id: string, hash: string, exp: number) =>
    createHmac("sha256", secret).update(`${id}:${hash}:${exp}`).digest("base64url");
  const row = (id: string) =>
    deps.db.prepare("SELECT * FROM attachments WHERE id = ?").get(id) as
      | {
          id: string;
          hash: string;
          name: string;
          mime: string;
          size: number;
          kind: string;
          path: string;
        }
      | undefined;

  return {
    async upload(req, { name, mime, deviceId }) {
      const cleanName = path.basename(name).slice(0, 200) || "file";
      const declared = Number(req.headers["content-length"] ?? 0);
      const problem = attachmentProblem(cleanName, mime, declared);
      if (problem) {
        throw new AuthError(
          problem,
          problem === "payload_too_large"
            ? "That file is too large."
            : "That kind of file cannot be attached.",
        );
      }
      const isImage = (ATTACHMENT_LIMITS.imageTypes as readonly string[]).includes(mime);
      const limit = isImage ? ATTACHMENT_LIMITS.imageBytes : ATTACHMENT_LIMITS.fileBytes;
      await mkdir(path.join(root, "incoming"), { recursive: true });
      const temp = path.join(root, "incoming", randomBytes(8).toString("hex"));
      const hash = createHash("sha256");
      let size = 0;
      let over = false;
      try {
        await new Promise<void>((resolve, reject) => {
          const out = createWriteStream(temp);
          req.on("data", (chunk: Buffer) => {
            size += chunk.length;
            // Checked while streaming, not after (08).
            if (size > limit) {
              if (over) return;
              over = true;
              req.destroy();
              // Reject once the file handle is closed, so the partial file can be removed.
              out.once("close", () =>
                reject(new AuthError("payload_too_large", "That file is too large.")),
              );
              out.destroy();
              return;
            }
            hash.update(chunk);
            out.write(chunk);
          });
          req.on("end", () => out.end());
          req.on("error", (error) => {
            if (!over) reject(error);
          });
          out.on("finish", resolve);
          out.on("error", reject);
        });
        const digest = hash.digest("hex");
        const ext = path
          .extname(cleanName)
          .toLowerCase()
          .replace(/[^.a-z0-9]/g, "");
        const finalPath = path.join(root, digest.slice(0, 2), `${digest}${ext}`);
        await mkdir(path.dirname(finalPath), { recursive: true });
        if (await stat(finalPath).catch(() => null)) await rm(temp, { force: true });
        else await rename(temp, finalPath);
        const ref: AttachmentRef = {
          id: deps.ids.next("attachment"),
          name: cleanName,
          mime,
          size,
          kind: isImage ? "image" : "file",
        };
        deps.db
          .prepare(
            "INSERT INTO attachments (id, hash, name, mime, size, kind, path, device_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .run(
            ref.id,
            digest,
            ref.name,
            mime,
            size,
            ref.kind,
            finalPath,
            deviceId,
            deps.clock.now(),
          );
        return ref;
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },
    signedUrl(id) {
      const r = row(id);
      if (!r) return null;
      const exp = deps.clock.now() + URL_TTL_MS;
      return `/api/attachments/${r.id}?exp=${exp}&sig=${sign(r.id, r.hash, exp)}`;
    },
    async serve(id, query, res) {
      const r = row(id);
      const exp = Number(query.get("exp") ?? 0);
      const sig = query.get("sig") ?? "";
      if (!r || exp < deps.clock.now()) return false;
      const expected = Buffer.from(sign(r.id, r.hash, exp));
      const given = Buffer.from(sig);
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
      res.writeHead(200, {
        "content-type": r.mime,
        "content-length": r.size,
        "x-content-type-options": "nosniff",
        "cache-control": "private, max-age=600",
        // Never rendered as a page: images inline, everything else as a download.
        "content-disposition": `${r.kind === "image" ? "inline" : "attachment"}; filename="${encodeURIComponent(r.name)}"`,
        "content-security-policy": "default-src 'none'; sandbox",
      });
      await new Promise<void>((resolve) => {
        createReadStream(r.path)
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
      const cutoff = deps.clock.now() - UNUSED_TTL_MS;
      const stale = deps.db
        .prepare(
          "DELETE FROM attachments WHERE message_id IS NULL AND created_at < ? RETURNING path",
        )
        .all(cutoff) as { path: string }[];
      const kept = new Set(
        (deps.db.prepare("SELECT DISTINCT path FROM attachments").all() as { path: string }[]).map(
          (r) => path.resolve(r.path),
        ),
      );
      let removed = 0;
      for (const p of new Set(stale.map((s) => path.resolve(s.path)))) {
        if (kept.has(p)) continue;
        await rm(p, { force: true });
        removed += 1;
      }
      // Half-written uploads from a crash.
      const incoming = path.join(root, "incoming");
      for (const name of await readdir(incoming).catch(() => [] as string[])) {
        const full = path.join(incoming, name);
        const info = await stat(full).catch(() => null);
        if (info && info.mtimeMs < cutoff) await rm(full, { force: true });
      }
      if (removed > 0) deps.logger.info("attachments swept", { removed });
      return removed;
    },
  };
}
