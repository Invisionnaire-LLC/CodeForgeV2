import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, stat, statfs } from "node:fs/promises";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import type { BuildKind } from "../buildInfo.ts";
import { type Migration, migrate } from "./migrations.ts";

export class DatabaseOwnerError extends Error {
  constructor(found: string, expected: BuildKind) {
    super(
      `This database belongs to a ${found} build; this is a ${expected} build. Dev and installed builds never share data.`,
    );
    this.name = "DatabaseOwnerError";
  }
}

export interface OpenedDatabase {
  writer: DatabaseSync;
  reader: DatabaseSync;
  installId: string;
  close(): void;
}

export interface OpenOptions {
  file: string;
  buildKind: BuildKind;
  backupDir: string;
  keepBackups?: number;
  migrations?: readonly Migration[];
  onProgress?: (message: string) => void;
}

function configure(db: DatabaseSync) {
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec("PRAGMA synchronous = NORMAL");
}

function readMeta(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
  return row ? String(row.value) : null;
}

function writeMeta(db: DatabaseSync, key: string, value: string) {
  db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING").run(
    key,
    value,
  );
}

/** Opens (creating or upgrading) the environment database. */
export async function openDatabase(options: OpenOptions): Promise<OpenedDatabase> {
  const writer = new DatabaseSync(options.file);
  try {
    configure(writer);
    writer.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const owner = readMeta(writer, "build_kind");
    if (owner !== null && owner !== options.buildKind) {
      throw new DatabaseOwnerError(owner, options.buildKind);
    }

    await migrate(writer, {
      ...(options.migrations ? { list: options.migrations } : {}),
      backup: (from) => backupBeforeUpgrade(writer, options, from),
      onProgress: (m) => options.onProgress?.(`Applying migration ${m.version} (${m.name})`),
    });
    writeMeta(writer, "build_kind", options.buildKind);
    writeMeta(writer, "install_id", randomUUID());
    const installId = readMeta(writer, "install_id") ?? "";

    const reader = new DatabaseSync(options.file);
    configure(reader);
    reader.exec("PRAGMA query_only = ON");
    return {
      writer,
      reader,
      installId,
      close() {
        reader.close();
        writer.close();
      },
    };
  } catch (error) {
    writer.close();
    throw error;
  }
}

/** Once per upgrade, before any migration runs; keeps the last few, never overwrites one. */
async function backupBeforeUpgrade(db: DatabaseSync, options: OpenOptions, from: number) {
  await mkdir(options.backupDir, { recursive: true });
  const { size } = await stat(options.file);
  const fs = await statfs(options.backupDir);
  const free = Number(fs.bavail) * Number(fs.bsize);
  if (free < size * 2) {
    throw new Error(
      `Not enough free disk space to back up the database before upgrading (need about ${Math.ceil((size * 2) / 1e6)} MB).`,
    );
  }
  const name = `codeforge-schema${from}-${new Date().toISOString().replace(/[:.]/g, "-")}.db`;
  options.onProgress?.(`Backing up the database before upgrading from schema ${from}`);
  await backup(db, path.join(options.backupDir, name));

  const keep = options.keepBackups ?? 3;
  const backups = (await readdir(options.backupDir)).filter((f) => f.endsWith(".db")).sort();
  for (const old of backups.slice(0, Math.max(0, backups.length - keep))) {
    await rm(path.join(options.backupDir, old), { force: true });
  }
}
