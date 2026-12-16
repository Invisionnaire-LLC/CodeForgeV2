import { existsSync } from "node:fs";
import { cp, mkdir, open, readdir, rename, stat } from "node:fs/promises";
import path from "node:path";

/**
 * Carrying a conversation between accounts of one provider (decision 263). Claude Code and Codex
 * keep a conversation as one JSONL file in the account's config folder, under the same relative
 * path in every folder. Before an account resumes a conversation, the newest copy of that file in
 * any of the provider's folders is copied into the account's own, so a thread moved to another
 * account (or back) continues where it stopped instead of starting over.
 */

/** Where a conversation's file is in one folder, or null when that folder has none. */
export type Locate = (home: string) => Promise<string | null>;

const sameFolder = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

async function modified(file: string): Promise<number | null> {
  try {
    return (await stat(file)).mtimeMs;
  } catch {
    return null;
  }
}

/**
 * Copies the newest copy of a conversation into `target` when another folder holds a newer one,
 * with its companion folder when it has one (Claude keeps subagent transcripts beside the file).
 * Returns the conversation's file in `target`, or null when no folder has it. A failure to read
 * `target` itself rejects: unsure is not gone (05 rule 15); other folders that cannot be read are
 * skipped.
 */
export async function carryConversation(input: {
  target: string;
  homes: readonly string[];
  locate: Locate;
  /** A folder that belongs with the file, copied with it (Claude: `<id>/` beside `<id>.jsonl`). */
  companion?: (file: string) => string | null;
}): Promise<string | null> {
  const { target, locate } = input;
  const local = await locate(target);
  const localAt = local ? await modified(local) : null;
  let newest: { home: string; file: string; at: number } | null = null;
  for (const home of input.homes) {
    if (sameFolder(home, target)) continue;
    const file = await locate(home).catch(() => null);
    const at = file ? await modified(file) : null;
    if (file && at !== null && (newest === null || at > newest.at)) newest = { home, file, at };
  }
  if (!newest || (localAt !== null && localAt >= newest.at)) return local;

  const destination = local ?? path.join(target, path.relative(newest.home, newest.file));
  await mkdir(path.dirname(destination), { recursive: true });
  // Copied beside it, then renamed, so the CLI never reads half a conversation.
  const partial = `${destination}.codeforge-${process.pid}.partial`;
  await cp(newest.file, partial, { preserveTimestamps: true });
  await rename(partial, destination);
  const from = input.companion?.(newest.file);
  const to = input.companion?.(destination);
  if (from && to && existsSync(from)) {
    await cp(from, to, { recursive: true, force: true, preserveTimestamps: true });
  }
  return destination;
}

/** Claude: `<config>/projects/<project folder>/<id>.jsonl`; any project folder will do. */
export function claudeLocate(id: string): Locate {
  return async (home) => {
    if (!/^[\w-]+$/.test(id)) return null;
    let projects: string[];
    try {
      projects = await readdir(path.join(home, "projects"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    for (const project of projects) {
      const file = path.join(home, "projects", project, `${id}.jsonl`);
      if (existsSync(file)) return file;
    }
    return null;
  };
}

/** Claude keeps a conversation's subagent transcripts in `<id>/` beside `<id>.jsonl`. */
export const claudeCompanion = (file: string) => file.replace(/\.jsonl$/, "");

/** Codex: `<home>/sessions/<yyyy>/<mm>/<dd>/rollout-<time>-<id>.jsonl`. */
export function codexLocate(id: string): Locate {
  const suffix = `-${id}.jsonl`;
  return async (home) => {
    if (!/^[\w-]+$/.test(id)) return null;
    const root = path.join(home, "sessions");
    let entries: string[];
    try {
      entries = await readdir(root, { recursive: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
    const found = entries.find((entry) => entry.endsWith(suffix));
    return found ? path.join(root, found) : null;
  };
}

/** The conversation a Codex rollout goes on from, and how much of its file; null when none. */
async function codexBase(file: string): Promise<{ id: string; bytes: number } | null> {
  const handle = await open(file);
  try {
    // The first line describes the conversation.
    for await (const line of handle.readLines({ autoClose: false })) {
      const base = JSON.parse(line)?.payload?.history_base;
      return typeof base?.thread_id === "string"
        ? { id: base.thread_id, bytes: Number(base.end_byte_offset) || 0 }
        : null;
    }
    return null;
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

/**
 * Carries a Codex conversation with the ones it was forked from (decision 355): a fork's file
 * holds only what came after and points into the original's, so Codex refuses it alone. An
 * original already there with the part the fork needs is left as it is.
 */
export async function carryCodex(input: {
  target: string;
  homes: readonly string[];
  id: string;
}): Promise<string | null> {
  const { target, homes } = input;
  const carried = await carryConversation({ target, homes, locate: codexLocate(input.id) });
  const seen = new Set([input.id]);
  for (let file = carried; file; ) {
    const base = await codexBase(file);
    if (!base || seen.has(base.id)) break;
    seen.add(base.id);
    const locate = codexLocate(base.id);
    const local = await locate(target);
    const enough = local !== null && (await stat(local)).size >= base.bytes;
    file = enough ? local : await carryConversation({ target, homes, locate });
  }
  return carried;
}
