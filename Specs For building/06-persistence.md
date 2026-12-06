# 06 — Persistence

## Storage

- One SQLite database in the data directory, WAL mode, foreign keys on, a busy timeout set.
- One writer connection serializes commits; separate read connections serve queries and streams.
- Large blobs (command output beyond a size cap, attachments, diffs) are files in the data
  directory addressed by content hash; rows hold references. Deleting a thread schedules blob
  cleanup through a maintenance job.
- Secrets are never in the database. Tokens for devices are stored hashed. Provider credentials
  belong to the provider CLIs' own config directories or to the OS keychain behind an interface.

## Tables (conceptual)

| Table | Key columns / purpose |
|---|---|
| meta | schema head version, install id, protocol version |
| events | global sequence, thread id (nullable), type, schema version, payload, createdAt. Bounded retention |
| receipts | command id (primary key), result payload, createdAt. Pruned after a retention window |
| jobs | see 04; indexed by status+nextRunAt and by thread id |
| projects, threads, runs, messages, items, asks, checkpoints, sessions | projections (current state) |
| project_actions | scope (global or project), fields from 03, sortOrder |
| provider_instances | config, auth state, catalog cache |
| devices | hashed token, scopes, revocation |
| settings | scoped key/value for environment and per-project overrides |
| thread_drafts | optional server-side composer drafts if cross-device drafts are wanted (v1.1) |

Index for the hot queries: threads by (project, archivedAt, lastActivityAt); items by (thread,
sequence); asks by (thread, status); runs by (thread, ordinal); jobs by (status, nextRunAt).

## Migrations

- Ordered list of numbered migrations, each in a transaction, recorded in meta.
- Start with **one baseline** schema; never edit a shipped migration.
- Every migration has a test that upgrades a fixture database built at the previous head.
- Startup refuses to run if the database is newer than the app (prevents downgrade corruption)
  and tells the user.
- A backup is taken before applying migrations on upgrade, using SQLite's online backup API
  (or copying the main file, WAL and shared-memory files together), once per upgrade, never
  overwritten by a retry. Keep the last few. Refuse the upgrade with a clear message if there is
  not enough free disk space. If the database path is a symlink, follow it; never replace the
  link with a file.
- While migrations run, the server reports progress so the desktop splash can wait on it instead
  of timing out.

## Retention

- Events: keep a bounded window by count and age; document the numbers in settings defaults.
- Receipts: keep long enough to cover client retry horizons (hours to days).
- Items output: cap stored size per command; keep head and tail with a "truncated" marker.
- Archived threads are kept; deleted threads are purged after a grace period.

## Data location and safety

- `CODEFORGE_HOME` default is per-user app data. Dev mode defaults to a different folder and
  refuses to open a database whose `meta` says it belongs to an installed build.
- Opening the same database from two server processes is prevented by a lock file; the second
  start fails with a clear message.
- Export/import: a "diagnostics bundle" with logs and anonymized state (no message text) is a
  v1.1 feature; keep the data model free of content in logs to enable it.
