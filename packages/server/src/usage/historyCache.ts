import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { UsageRecord } from "./records.ts";

// Only parsed usage goes to disk. Account ownership and prices are resolved anew on every read.
const record = z.object({
  provider: z.string(),
  at: z.number(),
  model: z.string(),
  session: z.string(),
  input: z.number(),
  cacheRead: z.number(),
  cacheWrite: z.number(),
  cacheWrite1h: z.number(),
  output: z.number(),
  speed: z.enum(["standard", "fast", "ultrafast"]),
  reportedCostUsd: z.number().nullable(),
  key: z.string().nullable(),
}) satisfies z.ZodType<UsageRecord>;
const entry = z.object({ since: z.number(), records: z.array(record) });

// Bump the version when the transcript parsers change. Never include project paths in filenames.
export function cacheKey(kind: string, file: string, size: number, mtimeMs: number): string {
  return createHash("sha256")
    .update(JSON.stringify([1, kind, file, size, mtimeMs]))
    .digest("hex");
}

/** One file per transcript so an active session need only replace its own figures. */
export async function historyCache(dir: string) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const unused = new Set((await readdir(dir)).filter((name) => /^[a-f0-9]{64}$/.test(name)));
  return {
    keep: (key: string) => unused.delete(key),
    async load(key: string, since: number) {
      try {
        const data = entry.parse(JSON.parse(await readFile(path.join(dir, key), "utf8")));
        return data.since <= since ? data.records : null;
      } catch {
        // An interrupted write or unreadable cache just means scanning this transcript again.
        return null;
      }
    },
    async save(key: string, since: number, records: UsageRecord[]) {
      await writeFile(path.join(dir, key), JSON.stringify({ since, records }), { mode: 0o600 });
    },
    async prune() {
      for (const key of unused) await unlink(path.join(dir, key)).catch(() => {});
    },
  };
}
