# Spike: SQLite under Node and Electron

**Status:** done, 2026-12-05. **Choice: `node:sqlite`.**

## Plain Node 26.14 (Windows 11, x64)

- `node:sqlite` loads without a flag and with no experimental warning. It bundles SQLite 3.54.1.
- `PRAGMA journal_mode=WAL` returns `wal`. `foreign_keys` and `busy_timeout` apply.
- 100,000 single-row inserts in one transaction took about 98 ms using `DatabaseSync` and a
  prepared statement.
- The online `backup()` API exists, and so does `db.isTransaction`.

## Electron 45.6.1 (Node 24.23.0), run as `ELECTRON_RUN_AS_NODE=1`

This is how the desktop app runs the server child (see [installer-size.md](installer-size.md)).

- `node:sqlite` loads with **no experimental warning**, again with SQLite 3.54.1.
- WAL mode, `foreign_keys` and `busy_timeout` work.
- 100,000 inserts in one transaction took about 103 ms.
- A second, read-only connection sees the committed rows (the one-writer, many-readers layout in
  spec 06).
- The online `backup()` produces a complete copy (100,000 rows), which is what the pre-migration
  backup needs.

## Choice

`node:sqlite`. There is no native module to rebuild per Electron ABI or architecture, which
removes a whole class of packaging failures (spec 11), and it costs zero extra installer files.
`better-sqlite3` stays the fallback if a needed feature turns out to be missing.
