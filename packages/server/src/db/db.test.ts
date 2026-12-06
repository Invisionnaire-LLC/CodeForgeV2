import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireLock, ServerAlreadyRunningError } from "./lock.ts";
import {
  DatabaseTooNewError,
  type Migration,
  migrate,
  migrations,
  readSchemaVersion,
  SCHEMA_HEAD,
} from "./migrations.ts";
import { DatabaseOwnerError, openDatabase } from "./open.ts";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "codeforge-db-"));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const fakeNext: Migration = {
  version: SCHEMA_HEAD + 1,
  name: "test-add-column",
  sql: "ALTER TABLE projects ADD COLUMN color TEXT",
};

describe("migrations", () => {
  it("creates a fresh database at the head", async () => {
    const db = new DatabaseSync(":memory:");
    expect(await migrate(db)).toEqual({ from: 0, to: SCHEMA_HEAD });
    expect(readSchemaVersion(db)).toBe(SCHEMA_HEAD);
    expect(await migrate(db)).toEqual({ from: SCHEMA_HEAD, to: SCHEMA_HEAD });
  });

  it("upgrades a database built at the previous head, backing it up first", async () => {
    const file = path.join(dir, "codeforge.db");
    const first = await openDatabase({
      file,
      buildKind: "dev",
      backupDir: path.join(dir, "backups"),
    });
    first.writer
      .prepare(
        "INSERT INTO projects (id, name, root_path, root_key, sort_order, created_at, updated_at) VALUES ('p', 'n', '/r', '/r', 0, 1, 1)",
      )
      .run();
    first.close();

    const upgraded = await openDatabase({
      file,
      buildKind: "dev",
      backupDir: path.join(dir, "backups"),
      migrations: [...migrations, fakeNext],
    });
    expect(readSchemaVersion(upgraded.writer)).toBe(SCHEMA_HEAD + 1);
    expect(upgraded.writer.prepare("SELECT name, color FROM projects").get()).toEqual({
      name: "n",
      color: null,
    });
    upgraded.close();
    const backups = await readdir(path.join(dir, "backups"));
    expect(backups).toHaveLength(1);
    const copy = new DatabaseSync(path.join(dir, "backups", backups[0] ?? ""));
    expect(readSchemaVersion(copy)).toBe(SCHEMA_HEAD);
    copy.close();
  });

  it("refuses a database written by a newer build", async () => {
    const db = new DatabaseSync(":memory:");
    await migrate(db, { list: [...migrations, fakeNext] });
    await expect(migrate(db)).rejects.toBeInstanceOf(DatabaseTooNewError);
  });

  it("carries the project board changed last over to the global board (decision 190)", async () => {
    const db = new DatabaseSync(":memory:");
    await migrate(db, { list: migrations.filter((m) => m.version <= 18) });
    const insert = db.prepare(
      "INSERT INTO projects (id, name, root_path, root_key, sort_order, created_at, updated_at, board) VALUES (?, ?, ?, ?, 0, 1, ?, ?)",
    );
    insert.run("p1", "older", "/a", "/a", 5, '{"version":1,"tiles":[],"from":"older"}');
    insert.run("p2", "newer", "/b", "/b", 9, '{"version":1,"tiles":[],"from":"newer"}');
    insert.run("p3", "none", "/c", "/c", 12, null);
    await migrate(db);
    expect(db.prepare("SELECT id, data FROM board").all()).toEqual([
      { id: 1, data: '{"version":1,"tiles":[],"from":"newer"}' },
    ]);
  });

  it("rolls back a failing migration and keeps the previous version", async () => {
    const db = new DatabaseSync(":memory:");
    await migrate(db);
    const broken: Migration = { version: SCHEMA_HEAD + 1, name: "broken", sql: "CREATE TABLE x (" };
    await expect(migrate(db, { list: [...migrations, broken] })).rejects.toThrow();
    expect(readSchemaVersion(db)).toBe(SCHEMA_HEAD);
  });
});

describe("openDatabase", () => {
  it("never lets a dev build open an installed build's database", async () => {
    const file = path.join(dir, "codeforge.db");
    const backupDir = path.join(dir, "backups");
    (await openDatabase({ file, buildKind: "installed", backupDir })).close();
    await expect(openDatabase({ file, buildKind: "dev", backupDir })).rejects.toBeInstanceOf(
      DatabaseOwnerError,
    );
  });

  it("uses WAL with foreign keys on", async () => {
    const opened = await openDatabase({
      file: path.join(dir, "codeforge.db"),
      buildKind: "dev",
      backupDir: path.join(dir, "backups"),
    });
    expect(opened.writer.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(opened.writer.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
    expect(opened.installId).toMatch(/^[0-9a-f-]{36}$/);
    opened.close();
  });
});

describe("acquireLock", () => {
  it("stops a second server from opening the same data directory", async () => {
    const file = path.join(dir, "server.lock");
    const lock = await acquireLock(file);
    // Simulate another live process holding the lock: the parent process is alive.
    await writeFile(file, `${process.ppid}\n`);
    await expect(acquireLock(file)).rejects.toBeInstanceOf(ServerAlreadyRunningError);
    await lock.release();
  });

  it("takes over a stale lock from a process that is gone", async () => {
    const file = path.join(dir, "server.lock");
    await writeFile(file, "999999999\n");
    const lock = await acquireLock(file);
    await lock.release();
  });
});
