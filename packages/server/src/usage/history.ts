import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import {
  codexState,
  mergeRecord,
  parseClaudeLine,
  parseCodexLine,
  type UsageRecord,
} from "./records.ts";

const DAY = 86_400_000;
/** How far back history is read; the Usage window shows at most 90 days. */
export const HISTORY_DAYS = 92;

/** The kinds of account whose CLI keeps a history this server can read. */
export type HistoryKind = "claude" | "codex";

interface Format {
  /** Where the transcripts are, under the CLI's config home. */
  folder: string;
  /** A line without any of these cannot hold usage, and is not parsed. */
  markers: readonly Buffer[];
  reader(): (line: unknown) => UsageRecord[];
}

const FORMATS: Record<HistoryKind, Format> = {
  claude: {
    folder: "projects",
    markers: [Buffer.from('"usage"')],
    reader: () => parseClaudeLine,
  },
  codex: {
    folder: "sessions",
    markers: [
      '"token_usage_record"',
      '"token_count"',
      '"turn_context"',
      '"thread_settings_applied"',
      '"session_meta"',
    ].map((marker) => Buffer.from(marker)),
    reader: () => {
      const state = codexState();
      return (line) => parseCodexLine(line, state);
    },
  },
};

const NEWLINE = 0x0a;

/** Reads a transcript's usage without holding the file, or its long lines, as text. */
async function readTranscript(file: string, format: Format, since: number): Promise<UsageRecord[]> {
  const read = format.reader();
  const records: UsageRecord[] = [];
  const take = (line: Buffer) => {
    if (!format.markers.some((marker) => line.includes(marker))) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line.toString("utf8"));
    } catch {
      return;
    }
    // Every line is read, old ones too: a Codex rollout's later lines depend on its earlier ones.
    for (const record of read(parsed)) if (record.at >= since) records.push(record);
  };
  let held: Buffer[] = [];
  for await (const chunk of createReadStream(file, {
    highWaterMark: 1 << 20,
  }) as AsyncIterable<Buffer>) {
    let start = 0;
    for (;;) {
      const end = chunk.indexOf(NEWLINE, start);
      if (end === -1) break;
      const piece = chunk.subarray(start, end);
      if (held.length > 0) {
        take(Buffer.concat([...held, piece]));
        held = [];
      } else take(piece);
      start = end + 1;
    }
    if (start < chunk.length) held.push(chunk.subarray(start));
  }
  // A last line without its newline is still being written; the next read takes it.
  return records;
}

async function transcripts(dir: string): Promise<string[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = await Promise.all(
    entries.map(async (entry) => {
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) return transcripts(child);
      return entry.isFile() && entry.name.endsWith(".jsonl") ? [child] : [];
    }),
  );
  return found.flat();
}

export interface HistorySource {
  kind: HistoryKind;
  /** The CLI's config home. */
  home: string;
  /** The account that home belongs to, which its requests are counted under (decision 267). */
  account?: string;
}

export interface UsageHistory {
  /** Whether a home has a history folder to read at all. */
  has(source: HistorySource): Promise<boolean>;
  /** Every request in these homes' histories from the last `HISTORY_DAYS` days, each once. */
  read(sources: readonly HistorySource[], now: number): Promise<UsageRecord[]>;
}

/**
 * Reads the CLIs' own session histories (decision 229). A transcript is read again only when its
 * size or time of change differs from the last read, and one not changed within the period holds
 * nothing from it. Requests are counted once however many lines and files repeat them: Claude
 * Code writes a message once per content block, and a resumed or forked session copies its
 * parent's lines.
 */
export function createUsageHistory(): UsageHistory {
  const cache = new Map<
    string,
    { size: number; mtimeMs: number; day: number; records: UsageRecord[] }
  >();
  let reading: Promise<unknown> = Promise.resolve();

  const folder = (source: HistorySource) => path.join(source.home, FORMATS[source.kind].folder);

  const readSource = async (source: HistorySource, since: number, seen: Set<string>) => {
    const format = FORMATS[source.kind];
    const lists: UsageRecord[][] = [];
    const day = Math.floor(since / DAY);
    for (const file of await transcripts(folder(source))) {
      if (seen.has(file)) continue;
      seen.add(file);
      const info = await stat(file).catch(() => null);
      if (!info || info.mtimeMs < since) {
        cache.delete(file);
        continue;
      }
      const held = cache.get(file);
      if (held && held.size === info.size && held.mtimeMs === info.mtimeMs && held.day === day) {
        lists.push(held.records);
        continue;
      }
      const records = await readTranscript(file, format, since).catch(() => []);
      cache.set(file, { size: info.size, mtimeMs: info.mtimeMs, day, records });
      lists.push(records);
    }
    return lists;
  };

  return {
    has: async (source) => (await stat(folder(source)).catch(() => null))?.isDirectory() ?? false,
    read: (sources, now) => {
      const since = Math.floor((now - HISTORY_DAYS * DAY) / DAY) * DAY;
      // One read at a time: two windows opening together share the files' cache, not the work.
      const next = reading.then(async () => {
        const seen = new Set<string>();
        const keyed = new Map<string, UsageRecord>();
        const records: UsageRecord[] = [];
        for (const source of sources) {
          for (const list of await readSource(source, since, seen)) {
            for (const read of list) {
              // A copy: the cached record is shared by every read.
              const record = source.account ? { ...read, account: source.account } : read;
              if (record.key === null) {
                records.push(record);
                continue;
              }
              const held = keyed.get(record.key);
              keyed.set(record.key, held ? mergeRecord(held, record) : record);
            }
          }
        }
        for (const file of cache.keys()) if (!seen.has(file)) cache.delete(file);
        return [...records, ...keyed.values()];
      });
      reading = next.catch(() => undefined);
      return next;
    },
  };
}
