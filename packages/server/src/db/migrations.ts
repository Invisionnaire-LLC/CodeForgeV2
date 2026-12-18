import type { DatabaseSync } from "node:sqlite";

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Never edit a shipped migration; add a new one. */
export const migrations: readonly Migration[] = [
  {
    version: 1,
    name: "baseline",
    sql: `
CREATE TABLE events (
  sequence INTEGER PRIMARY KEY,
  type TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  occurred_at INTEGER NOT NULL,
  command_id TEXT,
  project_id TEXT,
  thread_id TEXT,
  run_id TEXT,
  payload TEXT NOT NULL
);
CREATE INDEX events_by_thread ON events(thread_id, sequence);

CREATE TABLE receipts (
  command_id TEXT PRIMARY KEY,
  result TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  thread_id TEXT,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_error TEXT
);
CREATE INDEX jobs_by_status ON jobs(status, next_run_at);
CREATE INDEX jobs_by_thread ON jobs(thread_id);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  root_key TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  removed_at INTEGER
);
CREATE UNIQUE INDEX projects_active_root ON projects(root_key) WHERE removed_at IS NULL;

CREATE TABLE threads (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id),
  title TEXT NOT NULL,
  instance_id TEXT NOT NULL,
  runtime_mode TEXT NOT NULL,
  interaction_mode TEXT NOT NULL,
  status TEXT NOT NULL,
  archived_at INTEGER,
  pinned INTEGER NOT NULL,
  last_activity_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX threads_by_project ON threads(project_id, archived_at, last_activity_at);

CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  ordinal INTEGER NOT NULL,
  author TEXT NOT NULL,
  user_message_id TEXT,
  status TEXT NOT NULL,
  attempt INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  failure TEXT,
  created_at INTEGER NOT NULL,
  UNIQUE (thread_id, ordinal)
);
CREATE INDEX runs_by_status ON runs(thread_id, status);

CREATE TABLE messages (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  run_id TEXT NOT NULL REFERENCES runs(id),
  role TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX messages_by_run ON messages(run_id);

CREATE TABLE items (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  run_id TEXT NOT NULL REFERENCES runs(id),
  sequence INTEGER NOT NULL,
  kind TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  payload TEXT NOT NULL,
  native_ref TEXT,
  UNIQUE (thread_id, sequence)
);
CREATE UNIQUE INDEX items_by_native_ref ON items(run_id, native_ref) WHERE native_ref IS NOT NULL;
CREATE INDEX items_by_run_status ON items(run_id, status);
`,
  },
  {
    version: 2,
    name: "asks-and-stop",
    sql: `
ALTER TABLE runs ADD COLUMN stop_requested_at INTEGER;

CREATE TABLE asks (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  run_id TEXT NOT NULL REFERENCES runs(id),
  kind TEXT NOT NULL,
  prompt TEXT NOT NULL,
  detail TEXT NOT NULL,
  options TEXT NOT NULL,
  questions TEXT NOT NULL,
  status TEXT NOT NULL,
  answer TEXT,
  native_ref TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);
CREATE INDEX asks_by_thread_status ON asks(thread_id, status);
CREATE UNIQUE INDEX asks_by_native_ref ON asks(run_id, native_ref);
`,
  },
  {
    version: 3,
    name: "durability",
    sql: `
ALTER TABLE threads ADD COLUMN queue_paused INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD COLUMN recoveries INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN steer TEXT;
CREATE INDEX runs_queue ON runs(thread_id, status, created_at);

-- The provider's own conversation per thread and instance, to resume after a restart.
CREATE TABLE thread_sessions (
  thread_id TEXT NOT NULL REFERENCES threads(id),
  instance_id TEXT NOT NULL,
  native_session_id TEXT NOT NULL,
  PRIMARY KEY (thread_id, instance_id)
);

-- Every process the server spawns, so the next boot can reap survivors of a crash.
CREATE TABLE processes (
  pid INTEGER NOT NULL,
  spawned_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  PRIMARY KEY (pid, spawned_at)
);
`,
  },
  {
    version: 4,
    name: "workspace",
    sql: `
ALTER TABLE threads ADD COLUMN worktree TEXT;
ALTER TABLE threads ADD COLUMN deleted_at INTEGER;
ALTER TABLE threads ADD COLUMN head_checkpoint_id TEXT;
ALTER TABLE runs ADD COLUMN checkpoint_state TEXT NOT NULL DEFAULT 'none';
ALTER TABLE runs ADD COLUMN rolled_back_at INTEGER;
ALTER TABLE runs ADD COLUMN native_turn_ref TEXT;

-- Workspace snapshots under hidden git refs (07). The commit and tree stay on the server.
CREATE TABLE checkpoints (
  id TEXT PRIMARY KEY,
  thread_id TEXT NOT NULL REFERENCES threads(id),
  run_id TEXT,
  status TEXT NOT NULL,
  skipped TEXT NOT NULL,
  error TEXT,
  parent_id TEXT,
  commit_hash TEXT,
  tree TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX checkpoints_by_thread ON checkpoints(thread_id, created_at);
CREATE INDEX checkpoints_by_run ON checkpoints(run_id);

-- Repository hooks the user approved by exact content (S39).
CREATE TABLE hook_approvals (
  repo_key TEXT NOT NULL,
  digest TEXT NOT NULL,
  approved_at INTEGER NOT NULL,
  PRIMARY KEY (repo_key, digest)
);
`,
  },
  {
    version: 5,
    name: "accounts",
    sql: `
-- Provider instances ("accounts"): each with its own CLI config home (05).
CREATE TABLE provider_instances (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  available INTEGER NOT NULL,
  detail TEXT,
  home_dir TEXT,
  auth_state TEXT NOT NULL,
  identity TEXT,
  cli_version TEXT,
  catalog TEXT,
  capabilities TEXT NOT NULL,
  sort_order INTEGER NOT NULL
);
ALTER TABLE threads ADD COLUMN model_selection TEXT;
ALTER TABLE threads ADD COLUMN context TEXT;
ALTER TABLE threads ADD COLUMN handoff_pending INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 6,
    name: "devices",
    sql: `
-- Who may connect (08). Tokens and pairing codes are stored only as SHA-256 hashes.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  token_hash TEXT,
  scopes TEXT NOT NULL,
  mode_ceiling TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER
);
CREATE UNIQUE INDEX devices_by_token ON devices(token_hash);
CREATE TABLE pairings (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  label TEXT,
  scopes TEXT NOT NULL,
  mode_ceiling TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  redeemed_at INTEGER,
  device_id TEXT,
  cancelled_at INTEGER
);
`,
  },
  {
    version: 7,
    name: "attachments",
    sql: `
-- Uploaded files (S18): stored by content hash in the data directory, never in a project.
CREATE TABLE attachments (
  id TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  kind TEXT NOT NULL,
  path TEXT NOT NULL,
  message_id TEXT,
  device_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX attachments_unlinked ON attachments(message_id, created_at);
ALTER TABLE messages ADD COLUMN attachments TEXT;
`,
  },
  {
    version: 8,
    name: "usage limits",
    sql: `
-- A usage-limited run the user chose to retry once the limit resets, and each account's usage
-- windows as the provider last reported them (05 rule 17).
ALTER TABLE runs ADD COLUMN retry_at INTEGER;
ALTER TABLE provider_instances ADD COLUMN limits TEXT;
`,
  },
  {
    version: 9,
    name: "nested items",
    sql: `
-- A subagent's own work, nested under the subagent item that ran it (05 rule 14).
ALTER TABLE items ADD COLUMN parent_item_id TEXT;
`,
  },
  {
    version: 10,
    name: "settings and titles",
    sql: `
-- Server-wide settings the user changed; every other key keeps its default (14).
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Where a thread's title came from: generated titles never replace the user's.
ALTER TABLE threads ADD COLUMN title_source TEXT NOT NULL DEFAULT 'default';
UPDATE threads SET title_source = 'user' WHERE title <> 'New thread';
`,
  },
  {
    version: 11,
    name: "account options and project defaults",
    sql: `
-- Per-account CLI path, environment allowlist and accent color; a project's default account (05).
ALTER TABLE provider_instances ADD COLUMN binary_path TEXT;
ALTER TABLE provider_instances ADD COLUMN env_allowlist TEXT;
ALTER TABLE provider_instances ADD COLUMN accent_color TEXT;
ALTER TABLE projects ADD COLUMN default_instance_id TEXT;
`,
  },
  {
    version: 12,
    name: "project actions",
    sql: `
-- Saved one-click commands: global (no project) or for one project (03, project action).
CREATE TABLE project_actions (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  label TEXT NOT NULL,
  command TEXT NOT NULL,
  icon TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  run_on_worktree_create INTEGER NOT NULL,
  run_on_settle INTEGER NOT NULL,
  stop_on_settle INTEGER NOT NULL,
  background INTEGER NOT NULL,
  preview_url TEXT,
  open_preview_on_run INTEGER NOT NULL
);
CREATE INDEX project_actions_scope ON project_actions(project_id, sort_order);
`,
  },
  {
    version: 13,
    name: "unread",
    sql: `
-- When a thread last needed the user's eyes, and when a client last showed it (03, unread).
ALTER TABLE threads ADD COLUMN attention_at INTEGER;
ALTER TABLE threads ADD COLUMN last_read_at INTEGER;
`,
  },
  {
    version: 14,
    name: "themes",
    sql: `
-- Installed themes, shared by every client; which one is in use is each client's choice (10).
CREATE TABLE themes (id TEXT PRIMARY KEY, name TEXT NOT NULL, data TEXT NOT NULL);
`,
  },
  {
    version: 15,
    name: "scheduled tasks",
    sql: `
-- Prompts sent on a schedule (M8). The row is the schedule as clients see it; its planned runs
-- are jobs.
CREATE TABLE schedules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  data TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX schedules_project ON schedules(project_id);
`,
  },
  {
    version: 16,
    name: "acp agents",
    sql: `
-- An ACP agent account's own command arguments (M8); null uses the agent registry's.
ALTER TABLE provider_instances ADD COLUMN launch_args TEXT;
`,
  },
  {
    version: 17,
    name: "thread preview",
    sql: `
-- The page a thread's built-in preview panel shows (M8).
ALTER TABLE threads ADD COLUMN preview_url TEXT;
`,
  },
  {
    version: 18,
    name: "project board",
    sql: `
-- A project's module board as JSON; NULL is the default board (decision 182).
ALTER TABLE projects ADD COLUMN board TEXT;
`,
  },
  {
    version: 19,
    name: "global board",
    sql: `
-- One module board for every thread (decision 190). It starts as the project board changed last,
-- so an arranged board carries over; no row is the default board.
CREATE TABLE board (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
INSERT INTO board (id, data)
  SELECT 1, board FROM projects
  WHERE board IS NOT NULL AND removed_at IS NULL
  ORDER BY updated_at DESC LIMIT 1;
`,
  },
  {
    version: 20,
    name: "settled threads",
    sql: `
-- When the user put a thread away as done; NULL while it is in the main list (decision 214).
ALTER TABLE threads ADD COLUMN settled_at INTEGER;
`,
  },
  {
    version: 21,
    name: "run startup step",
    sql: `
-- What the provider reported before a running turn's first output ('connecting'); NULL otherwise.
ALTER TABLE runs ADD COLUMN startup TEXT;
`,
  },
  {
    version: 22,
    name: "project thread defaults",
    sql: `
-- A project's own defaults for new threads (decision 246), JSON; NULL uses the server's.
ALTER TABLE projects ADD COLUMN thread_defaults TEXT;
`,
  },
  {
    version: 23,
    name: "account marks",
    sql: `
-- What sits on the corner of an account's logo (decision 251), JSON; NULL shows letters.
ALTER TABLE provider_instances ADD COLUMN mark TEXT;
`,
  },
  {
    version: 24,
    name: "connectors",
    sql: `
-- A Claude account's claude.ai connectors as its last session reported them, and the ones the
-- user turned off (decision 272), JSON; NULL is none reported and none off.
ALTER TABLE provider_instances ADD COLUMN connectors TEXT;
ALTER TABLE provider_instances ADD COLUMN connectors_off TEXT;
`,
  },
  {
    version: 25,
    name: "local mcp",
    sql: `
-- The MCP servers set up on this machine for Claude, by name, source, transport and state only,
-- and the ones turned on for the account (decision 280), JSON; NULL is none.
ALTER TABLE provider_instances ADD COLUMN local_mcp TEXT;
ALTER TABLE provider_instances ADD COLUMN local_mcp_on TEXT;
`,
  },
  {
    version: 26,
    name: "gateway accounts",
    sql: `
-- The models an account offers in place of its provider's list, JSON ids; NULL keeps the
-- provider's (gateway accounts).
ALTER TABLE provider_instances ADD COLUMN custom_models TEXT;
-- Variables an account's CLI gets, set on the account. Written outside the event log, so a secret
-- value is never in an event or sent to a client; only the server reads it.
CREATE TABLE account_env (
  instance_id TEXT NOT NULL,
  name TEXT NOT NULL,
  value TEXT NOT NULL,
  secret INTEGER NOT NULL,
  PRIMARY KEY (instance_id, name)
);
`,
  },
  {
    version: 27,
    name: "gateway address",
    sql: `
-- The host a gateway account's CLI talks to, from its ANTHROPIC_BASE_URL; NULL for an account
-- that signs in to its provider (decision 294).
ALTER TABLE provider_instances ADD COLUMN gateway TEXT;
`,
  },
  {
    version: 28,
    name: "account logo and models switched off",
    sql: `
-- Model ids switched off for the picker, JSON; NULL switches none off (decision 295).
ALTER TABLE provider_instances ADD COLUMN hidden_models TEXT;
-- A logo shown in place of the agent's, such as aws; NULL shows the agent's (decision 295).
ALTER TABLE provider_instances ADD COLUMN logo TEXT;
`,
  },
  {
    version: 29,
    name: "no project",
    sql: `
-- 1 for the server's own "No project" project, whose threads each get a folder of their own.
ALTER TABLE projects ADD COLUMN scratch INTEGER NOT NULL DEFAULT 0;
`,
  },
  {
    version: 30,
    name: "custom modules",
    sql: `
-- Board modules an agent made (decision 319), and the small store each keeps of its own.
CREATE TABLE custom_modules (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE module_data (
  module_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (module_id, key)
);
`,
  },
  {
    version: 31,
    name: "account speed",
    sql: `
-- The speed the account's threads run at with none of their own; NULL follows the CLI's (decision 332).
ALTER TABLE provider_instances ADD COLUMN speed TEXT;
`,
  },
  {
    version: 32,
    name: "thread parent",
    sql: `
-- The thread whose agent started this one (start_thread, decision 381); NULL for the user's own.
ALTER TABLE threads ADD COLUMN parent_thread_id TEXT;
`,
  },
];

export const SCHEMA_HEAD = migrations.at(-1)?.version ?? 0;

export class DatabaseTooNewError extends Error {
  readonly found: number;
  constructor(found: number) {
    super(
      `This database was written by a newer CodeForge (schema ${found}; this build knows ${SCHEMA_HEAD}). Update CodeForge to open it.`,
    );
    this.name = "DatabaseTooNewError";
    this.found = found;
  }
}

export function readSchemaVersion(db: DatabaseSync): number {
  db.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
  const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get();
  return row ? Number(row.value) : 0;
}

export interface MigrateOptions {
  list?: readonly Migration[];
  /** Called once, before the first migration, when upgrading an existing database. */
  backup?: (fromVersion: number) => Promise<void>;
  onProgress?: (migration: Migration) => void;
}

/** Applies pending migrations, each in its own transaction, and records the head in `meta`. */
export async function migrate(
  db: DatabaseSync,
  options: MigrateOptions = {},
): Promise<{ from: number; to: number }> {
  const list = options.list ?? migrations;
  const head = list.at(-1)?.version ?? 0;
  const from = readSchemaVersion(db);
  if (from > head) throw new DatabaseTooNewError(from);
  const pending = list.filter((m) => m.version > from);
  if (pending.length === 0) return { from, to: from };
  if (from > 0) await options.backup?.(from);

  const setVersion = db.prepare(
    "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  for (const migration of pending) {
    options.onProgress?.(migration);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(migration.sql);
      setVersion.run(String(migration.version));
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return { from, to: head };
}
