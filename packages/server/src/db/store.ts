import type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementSync } from "node:sqlite";
import type {
  AskId,
  AskView,
  Board,
  CheckpointId,
  CheckpointView,
  CommandId,
  CommandResult,
  CustomModuleId,
  CustomModuleView,
  EventEnvelope,
  HistoryPage,
  InstanceId,
  InstanceView,
  ItemView,
  JobId,
  McpUsage,
  MessageView,
  ProjectActionView,
  ProjectId,
  RunId,
  RunView,
  ScheduleView,
  ThemeView,
  ThreadId,
  ThreadSnapshot,
  ThreadView,
} from "@codeforge/contracts";
import { MCP_HOURS, NO_CONNECTORS_OFF } from "@codeforge/contracts";
import type {
  AskRecord,
  AttachmentRecord,
  CheckpointRecord,
  EngineDb,
  ItemRecord,
  JobRow,
  JobStore,
  NewEventRecord,
  NewJob,
  ProjectRecord,
  ReadModel,
  Tx,
} from "@codeforge/core";

type Row = Record<string, SQLOutputValue>;

// Rows are written only through this module, so their column types are known.
const str = (v: SQLOutputValue | undefined) => v as string;
const num = (v: SQLOutputValue | undefined) => Number(v);
const numOrNull = (v: SQLOutputValue | undefined) =>
  v === null || v === undefined ? null : Number(v);
const json = <T>(v: SQLOutputValue | undefined) => JSON.parse(v as string) as T;

const toProject = (r: Row): ProjectRecord => ({
  id: str(r.id) as ProjectId,
  name: str(r.name),
  rootPath: str(r.root_path),
  rootKey: str(r.root_key),
  sortOrder: num(r.sort_order),
  defaultInstanceId: (r.default_instance_id ?? null) as ProjectRecord["defaultInstanceId"],
  board: r.board === null || r.board === undefined ? null : json<ProjectRecord["board"]>(r.board),
  threadDefaults:
    r.thread_defaults === null || r.thread_defaults === undefined
      ? null
      : json<ProjectRecord["threadDefaults"]>(r.thread_defaults),
  scratch: num(r.scratch) === 1,
  createdAt: num(r.created_at),
  updatedAt: num(r.updated_at),
  removedAt: numOrNull(r.removed_at),
});

const toProjectView = ({ rootKey: _k, removedAt: _r, ...view }: ProjectRecord) => view;

const toThread = (r: Row): ThreadView => ({
  id: str(r.id) as ThreadId,
  projectId: str(r.project_id) as ProjectId,
  title: str(r.title),
  instanceId: str(r.instance_id) as ThreadView["instanceId"],
  runtimeMode: str(r.runtime_mode) as ThreadView["runtimeMode"],
  interactionMode: str(r.interaction_mode) as ThreadView["interactionMode"],
  status: str(r.status) as ThreadView["status"],
  archivedAt: numOrNull(r.archived_at),
  pinned: num(r.pinned) === 1,
  settledAt: numOrNull(r.settled_at),
  queuePaused: num(r.queue_paused) === 1,
  worktree: r.worktree === null || r.worktree === undefined ? null : json(r.worktree),
  // Selections stored before agent modes (M8) have no agentMode.
  modelSelection: {
    model: null,
    effort: null,
    agentMode: null,
    ...(r.model_selection
      ? (json(r.model_selection) as Partial<ThreadView["modelSelection"]>)
      : {}),
  },
  context: r.context ? json(r.context) : null,
  handoffPending: num(r.handoff_pending ?? 0) === 1,
  previewUrl: (r.preview_url ?? null) as string | null,
  titleSource: (r.title_source ?? "default") as ThreadView["titleSource"],
  parentThreadId: (r.parent_thread_id ?? null) as ThreadView["parentThreadId"],
  attentionAt: numOrNull(r.attention_at),
  lastReadAt: numOrNull(r.last_read_at),
  lastActivityAt: num(r.last_activity_at),
  createdAt: num(r.created_at),
  updatedAt: num(r.updated_at),
});

const toRun = (r: Row): RunView => ({
  id: str(r.id) as RunId,
  threadId: str(r.thread_id) as ThreadId,
  ordinal: num(r.ordinal),
  author: str(r.author) as RunView["author"],
  userMessageId: (r.user_message_id ?? null) as RunView["userMessageId"],
  status: str(r.status) as RunView["status"],
  attempt: num(r.attempt),
  startedAt: numOrNull(r.started_at),
  endedAt: numOrNull(r.ended_at),
  failure: r.failure === null ? null : json<RunView["failure"]>(r.failure),
  stopRequestedAt: numOrNull(r.stop_requested_at),
  recoveries: num(r.recoveries ?? 0),
  checkpointState: str(r.checkpoint_state ?? "none") as RunView["checkpointState"],
  rolledBackAt: numOrNull(r.rolled_back_at),
  retryAt: numOrNull(r.retry_at),
  startup: (r.startup ?? null) as RunView["startup"],
  createdAt: num(r.created_at),
});

const toAction = (r: Row): ProjectActionView => ({
  id: str(r.id) as ProjectActionView["id"],
  projectId: (r.project_id ?? null) as ProjectActionView["projectId"],
  label: str(r.label),
  command: str(r.command),
  icon: str(r.icon) as ProjectActionView["icon"],
  sortOrder: num(r.sort_order),
  runOnWorktreeCreate: num(r.run_on_worktree_create) === 1,
  runOnSettle: num(r.run_on_settle) === 1,
  stopOnSettle: num(r.stop_on_settle) === 1,
  background: num(r.background) === 1,
  previewUrl: (r.preview_url ?? null) as string | null,
  openPreviewOnRun: num(r.open_preview_on_run) === 1,
});

type StoredCatalog = NonNullable<InstanceView["catalog"]>;

const toInstance = (r: Row): InstanceView => ({
  id: str(r.id) as InstanceId,
  kind: str(r.kind),
  label: str(r.label),
  enabled: num(r.enabled) === 1,
  available: num(r.available) === 1,
  ...(r.detail ? { detail: str(r.detail) } : {}),
  homeDir: (r.home_dir ?? null) as string | null,
  authState: str(r.auth_state) as InstanceView["authState"],
  identity: (r.identity ?? null) as string | null,
  gateway: (r.gateway ?? null) as string | null,
  hiddenModels: r.hidden_models ? json(r.hidden_models) : [],
  speed: (r.speed ?? null) as string | null,
  logo: (r.logo ?? null) as InstanceView["logo"],
  cliVersion: (r.cli_version ?? null) as string | null,
  // Catalogs stored before agent modes (M8) have none.
  catalog: r.catalog
    ? {
        agentModes: [],
        defaultAgentMode: null,
        ...json<Omit<StoredCatalog, "agentModes" | "defaultAgentMode"> & Partial<StoredCatalog>>(
          r.catalog,
        ),
      }
    : null,
  capabilities: json(r.capabilities),
  sortOrder: num(r.sort_order),
  limits: r.limits ? json(r.limits) : [],
  binaryPath: (r.binary_path ?? null) as string | null,
  envAllowlist: r.env_allowlist ? json(r.env_allowlist) : null,
  launchArgs: r.launch_args ? json(r.launch_args) : null,
  accentColor: (r.accent_color ?? null) as string | null,
  mark: r.mark ? json(r.mark) : null,
  connectors: r.connectors ? json(r.connectors) : [],
  connectorsOff: r.connectors_off ? json(r.connectors_off) : { ...NO_CONNECTORS_OFF },
  localMcp: r.local_mcp ? json(r.local_mcp) : [],
  localMcpOn: r.local_mcp_on ? json(r.local_mcp_on) : [],
  customModels: r.custom_models ? json(r.custom_models) : [],
});

const toCheckpoint = (r: Row): CheckpointRecord => ({
  id: str(r.id) as CheckpointId,
  threadId: str(r.thread_id) as ThreadId,
  runId: (r.run_id ?? null) as RunId | null,
  status: str(r.status) as CheckpointView["status"],
  skipped: json<CheckpointView["skipped"]>(r.skipped),
  error: (r.error ?? null) as string | null,
  parentId: (r.parent_id ?? null) as CheckpointId | null,
  commit: (r.commit_hash ?? null) as string | null,
  tree: (r.tree ?? null) as string | null,
  createdAt: num(r.created_at),
});

const toCheckpointView = ({
  parentId: _p,
  commit: _c,
  tree: _t,
  ...view
}: CheckpointRecord): CheckpointView => view;

const toAsk = (r: Row): AskRecord => ({
  id: str(r.id) as AskId,
  threadId: str(r.thread_id) as ThreadId,
  runId: str(r.run_id) as RunId,
  kind: str(r.kind) as AskView["kind"],
  prompt: str(r.prompt),
  detail: json<AskView["detail"]>(r.detail),
  options: json<AskView["options"]>(r.options),
  questions: json<AskView["questions"]>(r.questions),
  status: str(r.status) as AskView["status"],
  answer: r.answer === null ? null : json<AskView["answer"]>(r.answer),
  nativeRef: str(r.native_ref),
  createdAt: num(r.created_at),
  resolvedAt: numOrNull(r.resolved_at),
});

const toAskView = ({ nativeRef: _n, ...view }: AskRecord): AskView => view;

const toMessage = (r: Row): MessageView => ({
  id: str(r.id) as MessageView["id"],
  threadId: str(r.thread_id) as ThreadId,
  runId: str(r.run_id) as RunId,
  role: str(r.role) as MessageView["role"],
  text: str(r.text),
  steer: (r.steer ?? null) as MessageView["steer"],
  attachments: r.attachments ? json<MessageView["attachments"]>(r.attachments) : [],
  createdAt: num(r.created_at),
});

const toItem = (r: Row): ItemRecord => ({
  id: str(r.id) as ItemView["id"],
  threadId: str(r.thread_id) as ThreadId,
  runId: str(r.run_id) as RunId,
  sequence: num(r.sequence),
  kind: str(r.kind) as ItemView["kind"],
  status: str(r.status) as ItemView["status"],
  startedAt: num(r.started_at),
  endedAt: numOrNull(r.ended_at),
  payload: json<ItemView["payload"]>(r.payload),
  nativeRef: (r.native_ref ?? null) as string | null,
  parentItemId: (r.parent_item_id ?? null) as ItemView["id"] | null,
});

const toItemView = ({ nativeRef: _n, ...view }: ItemRecord): ItemView => view;

const toEvent = (r: Row): EventEnvelope => ({
  sequence: num(r.sequence),
  type: str(r.type),
  schemaVersion: num(r.schema_version),
  occurredAt: num(r.occurred_at),
  ...(r.command_id ? { commandId: str(r.command_id) as CommandId } : {}),
  ...(r.project_id ? { projectId: str(r.project_id) as ProjectId } : {}),
  ...(r.thread_id ? { threadId: str(r.thread_id) as ThreadId } : {}),
  ...(r.run_id ? { runId: str(r.run_id) as RunId } : {}),
  payload: json<unknown>(r.payload),
});

const toJob = (r: Row): JobRow => ({
  id: str(r.id) as JobId,
  type: str(r.type) as JobRow["type"],
  threadId: (r.thread_id ?? null) as ThreadId | null,
  payload: json<JobRow["payload"]>(r.payload),
  status: str(r.status) as JobRow["status"],
  attempts: num(r.attempts),
  nextRunAt: num(r.next_run_at),
  createdAt: num(r.created_at),
  lastError: (r.last_error ?? null) as string | null,
});

type Encoder = (value: unknown) => SQLInputValue;
const plain: Encoder = (v) => (v === undefined ? null : (v as SQLInputValue));
const asJson: Encoder = (v) => (v === null || v === undefined ? null : JSON.stringify(v));
const asBool: Encoder = (v) => (v ? 1 : 0);

/** camelCase field → [column, encoder]. Unknown fields in a patch are a programming error. */
type ColumnMap = Readonly<Record<string, readonly [string, Encoder]>>;

const projectColumns: ColumnMap = {
  name: ["name", plain],
  rootPath: ["root_path", plain],
  rootKey: ["root_key", plain],
  sortOrder: ["sort_order", plain],
  defaultInstanceId: ["default_instance_id", plain],
  board: ["board", asJson],
  threadDefaults: ["thread_defaults", asJson],
  scratch: ["scratch", asBool],
  createdAt: ["created_at", plain],
  updatedAt: ["updated_at", plain],
  removedAt: ["removed_at", plain],
};
const threadColumns: ColumnMap = {
  projectId: ["project_id", plain],
  title: ["title", plain],
  instanceId: ["instance_id", plain],
  runtimeMode: ["runtime_mode", plain],
  interactionMode: ["interaction_mode", plain],
  status: ["status", plain],
  archivedAt: ["archived_at", plain],
  pinned: ["pinned", asBool],
  settledAt: ["settled_at", plain],
  queuePaused: ["queue_paused", asBool],
  worktree: ["worktree", asJson],
  modelSelection: ["model_selection", asJson],
  context: ["context", asJson],
  handoffPending: ["handoff_pending", asBool],
  previewUrl: ["preview_url", plain],
  titleSource: ["title_source", plain],
  parentThreadId: ["parent_thread_id", plain],
  attentionAt: ["attention_at", plain],
  lastReadAt: ["last_read_at", plain],
  lastActivityAt: ["last_activity_at", plain],
  createdAt: ["created_at", plain],
  updatedAt: ["updated_at", plain],
};
const runColumns: ColumnMap = {
  threadId: ["thread_id", plain],
  ordinal: ["ordinal", plain],
  author: ["author", plain],
  userMessageId: ["user_message_id", plain],
  status: ["status", plain],
  attempt: ["attempt", plain],
  startedAt: ["started_at", plain],
  endedAt: ["ended_at", plain],
  failure: ["failure", asJson],
  stopRequestedAt: ["stop_requested_at", plain],
  recoveries: ["recoveries", plain],
  checkpointState: ["checkpoint_state", plain],
  rolledBackAt: ["rolled_back_at", plain],
  retryAt: ["retry_at", plain],
  startup: ["startup", plain],
  createdAt: ["created_at", plain],
};
const actionColumns: ColumnMap = {
  projectId: ["project_id", plain],
  label: ["label", plain],
  command: ["command", plain],
  icon: ["icon", plain],
  sortOrder: ["sort_order", plain],
  runOnWorktreeCreate: ["run_on_worktree_create", asBool],
  runOnSettle: ["run_on_settle", asBool],
  stopOnSettle: ["stop_on_settle", asBool],
  background: ["background", asBool],
  previewUrl: ["preview_url", plain],
  openPreviewOnRun: ["open_preview_on_run", asBool],
};
const instanceColumns: ColumnMap = {
  kind: ["kind", plain],
  label: ["label", plain],
  enabled: ["enabled", asBool],
  available: ["available", asBool],
  detail: ["detail", plain],
  homeDir: ["home_dir", plain],
  authState: ["auth_state", plain],
  identity: ["identity", plain],
  gateway: ["gateway", plain],
  hiddenModels: ["hidden_models", asJson],
  speed: ["speed", plain],
  logo: ["logo", plain],
  cliVersion: ["cli_version", plain],
  catalog: ["catalog", asJson],
  capabilities: ["capabilities", asJson],
  sortOrder: ["sort_order", plain],
  limits: ["limits", asJson],
  binaryPath: ["binary_path", plain],
  envAllowlist: ["env_allowlist", asJson],
  launchArgs: ["launch_args", asJson],
  accentColor: ["accent_color", plain],
  mark: ["mark", asJson],
  connectors: ["connectors", asJson],
  connectorsOff: ["connectors_off", asJson],
  localMcp: ["local_mcp", asJson],
  localMcpOn: ["local_mcp_on", asJson],
  customModels: ["custom_models", asJson],
};
const checkpointColumns: ColumnMap = {
  threadId: ["thread_id", plain],
  runId: ["run_id", plain],
  status: ["status", plain],
  skipped: ["skipped", asJson],
  error: ["error", plain],
  parentId: ["parent_id", plain],
  commit: ["commit_hash", plain],
  tree: ["tree", plain],
  createdAt: ["created_at", plain],
};
const askColumns: ColumnMap = {
  threadId: ["thread_id", plain],
  runId: ["run_id", plain],
  kind: ["kind", plain],
  prompt: ["prompt", plain],
  detail: ["detail", asJson],
  options: ["options", asJson],
  questions: ["questions", asJson],
  status: ["status", plain],
  answer: ["answer", asJson],
  nativeRef: ["native_ref", plain],
  createdAt: ["created_at", plain],
  resolvedAt: ["resolved_at", plain],
};
const messageColumns: ColumnMap = {
  threadId: ["thread_id", plain],
  runId: ["run_id", plain],
  role: ["role", plain],
  text: ["text", plain],
  steer: ["steer", plain],
  attachments: ["attachments", asJson],
  createdAt: ["created_at", plain],
};
const itemColumns: ColumnMap = {
  threadId: ["thread_id", plain],
  runId: ["run_id", plain],
  sequence: ["sequence", plain],
  kind: ["kind", plain],
  status: ["status", plain],
  startedAt: ["started_at", plain],
  endedAt: ["ended_at", plain],
  payload: ["payload", asJson],
  nativeRef: ["native_ref", plain],
  parentItemId: ["parent_item_id", plain],
};

function encode(map: ColumnMap, record: Record<string, unknown>): [string[], SQLInputValue[]] {
  const columns: string[] = [];
  const values: SQLInputValue[] = [];
  for (const [field, value] of Object.entries(record)) {
    if (field === "id") continue;
    const spec = map[field];
    if (!spec) throw new Error(`unknown field ${field}`);
    columns.push(spec[0]);
    values.push(spec[1](value));
  }
  return [columns, values];
}

/** One run's usage as recorded: when, on which account, the thread's chosen model, the figures. */
/** A run CodeForge made, for telling which account wrote a CLI history's request (decision 267). */
export interface UsageRun {
  /** The native conversation the run's thread holds. */
  session: string;
  startedAt: number;
  endedAt: number | null;
  instanceId: string;
}

export interface UsageRow {
  at: number;
  threadId: string;
  instanceId: string;
  threadModel: string | null;
  /** The usage item's payload, as stored JSON. */
  payload: string;
}

export interface Store extends EngineDb, JobStore {
  shellSnapshot(): {
    sequence: number;
    projects: ReturnType<typeof toProjectView>[];
    threads: ThreadView[];
    instances: InstanceView[];
    actions: ProjectActionView[];
    themes: ThemeView[];
    schedules: ScheduleView[];
    board: Board | null;
    modules: CustomModuleView[];
  };
  /** Whether any account was ever recorded (first boot seeds the built-in ones). */
  hasInstanceEvents(): boolean;
  /** Threads of a project, archived and deleted ones included, that saved any checkpoint. */
  projectThreadsWithCheckpoints(projectId: ProjectId): ThreadId[];
  threadSnapshot(threadId: ThreadId): { sequence: number; data: ThreadSnapshot } | null;
  /** Events after `sequence`, oldest first, or null if the log no longer reaches back that far. */
  eventsAfter(sequence: number, limit: number): EventEnvelope[] | null;
  /** Non-terminal runs that had begun: what a restart leaves behind. */
  unsettledStartedRuns(): RunView[];
  /** Subagents still shown at work after their turn ended (decision 357). */
  leftRunning(): { runId: RunId; attempt: number; nativeRef: string }[];
  /** Runs older than `beforeOrdinal`, newest page first, with their messages, items and asks. */
  historyPage(threadId: ThreadId, beforeOrdinal: number, limit: number): HistoryPage;
  /** The usage each run reported since `since`, oldest first (decision 227). */
  usageRows(since: number): UsageRow[];
  /** Every version of a thread's artifacts, oldest first, with whether it was rolled back. */
  artifactItems(threadId: ThreadId): { payload: string; at: number; rolledBack: boolean }[];
  usageRuns(since: number): UsageRun[];
  /** The project's MCP tool calls, counted by name, most first (decision 276). */
  /** A project's MCP calls by tool name, with each one's last 24 hours up to `now` (decision 327). */
  mcpCalls(projectId: ProjectId, now: number): McpUsage["calls"];
  /** A custom module's own data (decision 319): not event-sourced, the last write wins. */
  moduleData(id: CustomModuleId): Record<string, string>;
  setModuleData(id: CustomModuleId, key: string, value: string | null): void;
  /** Running jobs back to pending, except those tied to a lost provider process: retired. */
  recoverJobs(retireTypes: readonly string[]): { pending: number; retired: number };
  recordProcess(pid: number, spawnedAt: number, kind: string): void;
  forgetProcess(pid: number, spawnedAt: number): void;
  recordedProcesses(): { pid: number; spawnedAt: number; kind: string }[];
  clearProcesses(): void;
  hookApproved(repoKey: string, digest: string): boolean;
  approveHooks(repoKey: string, digest: string, at: number): void;
}

export interface StoreOptions {
  /** Runs per thread snapshot window. */
  snapshotRuns?: number;
  /** Items per thread snapshot window. */
  snapshotItems?: number;
}

/**
 * The writer connection serializes commits. Snapshots read through `reader` (a second connection
 * on the same file) inside a read transaction, so a snapshot and its sequence agree.
 */
export function createStore(
  writer: DatabaseSync,
  reader: DatabaseSync,
  options: StoreOptions = {},
): Store {
  const snapshotRuns = options.snapshotRuns ?? 50;
  const snapshotItems = options.snapshotItems ?? 2000;
  const cache = new Map<string, StatementSync>();
  const prep = (db: DatabaseSync, sql: string) => {
    const key = `${db === writer ? "w" : "r"}:${sql}`;
    let statement = cache.get(key);
    if (!statement) {
      statement = db.prepare(sql);
      cache.set(key, statement);
    }
    return statement;
  };
  const one = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
    prep(db, sql).get(...params) as Row | undefined;
  const all = (db: DatabaseSync, sql: string, ...params: SQLInputValue[]) =>
    prep(db, sql).all(...params) as Row[];
  const run = (sql: string, ...params: SQLInputValue[]) => prep(writer, sql).run(...params);
  /** A saved module; one saved before decision 323 has no powers. */
  const moduleOf = (data: SQLOutputValue | undefined): CustomModuleView => {
    const saved = json<Partial<CustomModuleView> & Omit<CustomModuleView, "powers" | "off">>(data);
    return { ...saved, powers: saved.powers ?? [], off: saved.off ?? [] };
  };
  /** By name, as the module list shows them. */
  const customModules = (db: DatabaseSync) =>
    all(db, "SELECT data FROM custom_modules")
      .map((r) => moduleOf(r.data))
      .sort((a, b) => a.name.localeCompare(b.name));

  function insert(table: string, map: ColumnMap, record: { id: string }) {
    const [columns, values] = encode(map, record as unknown as Record<string, unknown>);
    run(
      `INSERT INTO ${table} (id, ${columns.join(", ")}) VALUES (?, ${columns.map(() => "?").join(", ")})`,
      record.id,
      ...values,
    );
  }
  function update(table: string, map: ColumnMap, id: string, patch: object) {
    const [columns, values] = encode(map, patch as Record<string, unknown>);
    if (columns.length === 0) return;
    run(
      `UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`,
      ...values,
      id,
    );
  }

  const read: ReadModel = {
    project: (id) => {
      const r = one(writer, "SELECT * FROM projects WHERE id = ?", id);
      return r ? toProject(r) : null;
    },
    activeProjectByRootKey: (rootKey) => {
      const r = one(
        writer,
        "SELECT * FROM projects WHERE root_key = ? AND removed_at IS NULL",
        rootKey,
      );
      return r ? toProject(r) : null;
    },
    maxProjectSortOrder: () =>
      num(one(writer, "SELECT COALESCE(MAX(sort_order), -1) AS m FROM projects")?.m),
    unarchivedThreadIds: (projectId) =>
      all(
        writer,
        "SELECT id FROM threads WHERE project_id = ? AND archived_at IS NULL AND deleted_at IS NULL",
        projectId,
      ).map((r) => str(r.id) as ThreadId),
    thread: (id) => {
      const r = one(writer, "SELECT * FROM threads WHERE id = ? AND deleted_at IS NULL", id);
      return r ? toThread(r) : null;
    },
    run: (id) => {
      const r = one(writer, "SELECT * FROM runs WHERE id = ?", id);
      return r ? toRun(r) : null;
    },
    activeRun: (threadId) => {
      const r = one(
        writer,
        "SELECT * FROM runs WHERE thread_id = ? AND status IN ('starting', 'running', 'waiting') ORDER BY ordinal LIMIT 1",
        threadId,
      );
      return r ? toRun(r) : null;
    },
    nextQueuedRun: (threadId) => {
      const r = one(
        writer,
        "SELECT * FROM runs WHERE thread_id = ? AND status = 'queued' ORDER BY created_at, ordinal LIMIT 1",
        threadId,
      );
      return r ? toRun(r) : null;
    },
    lastRun: (threadId) => {
      const r = one(
        writer,
        "SELECT * FROM runs WHERE thread_id = ? ORDER BY ordinal DESC LIMIT 1",
        threadId,
      );
      return r ? toRun(r) : null;
    },
    maxRunOrdinal: (threadId) =>
      num(
        one(writer, "SELECT COALESCE(MAX(ordinal), 0) AS m FROM runs WHERE thread_id = ?", threadId)
          ?.m,
      ),
    userMessageOfRun: (runId) => {
      const r = one(
        writer,
        "SELECT * FROM messages WHERE run_id = ? AND role = 'user' LIMIT 1",
        runId,
      );
      return r ? toMessage(r) : null;
    },
    message: (id) => {
      const r = one(writer, "SELECT * FROM messages WHERE id = ?", id);
      return r ? toMessage(r) : null;
    },
    pendingSteers: (runId) =>
      all(
        writer,
        "SELECT * FROM messages WHERE run_id = ? AND steer = 'pending' ORDER BY created_at, rowid",
        runId,
      ).map(toMessage),
    nativeSession: (threadId, instanceId) => {
      const r = one(
        writer,
        "SELECT native_session_id FROM thread_sessions WHERE thread_id = ? AND instance_id = ?",
        threadId,
        instanceId,
      );
      return r ? str(r.native_session_id) : null;
    },
    itemByNativeRef: (runId, nativeRef) => {
      const r = one(
        writer,
        "SELECT * FROM items WHERE run_id = ? AND native_ref = ?",
        runId,
        nativeRef,
      );
      return r ? toItem(r) : null;
    },
    runsWithItemKind: (threadId, kind) =>
      all(
        writer,
        "SELECT DISTINCT run_id FROM items WHERE thread_id = ? AND kind = ?",
        threadId,
        kind,
      ).map((r) => str(r.run_id) as RunId),
    subagentItems: (threadId) =>
      all(
        writer,
        "SELECT * FROM items WHERE thread_id = ? AND kind = 'subagent' ORDER BY sequence",
        threadId,
      ).map(toItem),
    openItems: (runId) =>
      all(
        writer,
        "SELECT * FROM items WHERE run_id = ? AND status = 'running' ORDER BY sequence",
        runId,
      ).map(toItem),
    ask: (id) => {
      const r = one(writer, "SELECT * FROM asks WHERE id = ?", id);
      return r ? toAsk(r) : null;
    },
    askByNativeRef: (runId, nativeRef) => {
      const r = one(
        writer,
        "SELECT * FROM asks WHERE run_id = ? AND native_ref = ?",
        runId,
        nativeRef,
      );
      return r ? toAsk(r) : null;
    },
    openAsks: (runId) =>
      all(
        writer,
        "SELECT * FROM asks WHERE run_id = ? AND status = 'open' ORDER BY created_at",
        runId,
      ).map(toAsk),
    openAskCount: (threadId) =>
      num(
        one(
          writer,
          "SELECT COUNT(*) AS c FROM asks WHERE thread_id = ? AND status = 'open'",
          threadId,
        )?.c,
      ),
    maxItemSequence: (threadId) =>
      num(
        one(
          writer,
          "SELECT COALESCE(MAX(sequence), 0) AS m FROM items WHERE thread_id = ?",
          threadId,
        )?.m,
      ),
    runsOf: (threadId) =>
      all(writer, "SELECT * FROM runs WHERE thread_id = ? ORDER BY ordinal", threadId).map(toRun),
    runNativeTurnRef: (runId) => {
      const r = one(writer, "SELECT native_turn_ref FROM runs WHERE id = ?", runId);
      return (r?.native_turn_ref ?? null) as string | null;
    },
    checkpoint: (id) => {
      const r = one(writer, "SELECT * FROM checkpoints WHERE id = ?", id);
      return r ? toCheckpoint(r) : null;
    },
    checkpointOfRun: (runId) => {
      const r = one(
        writer,
        "SELECT * FROM checkpoints WHERE run_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
        runId,
      );
      return r ? toCheckpoint(r) : null;
    },
    baselineCheckpoint: (threadId) => {
      const r = one(
        writer,
        "SELECT * FROM checkpoints WHERE thread_id = ? AND run_id IS NULL ORDER BY created_at, rowid LIMIT 1",
        threadId,
      );
      return r ? toCheckpoint(r) : null;
    },
    checkpointCount: (threadId) =>
      num(one(writer, "SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?", threadId)?.c),
    pendingCheckpointCount: (threadId) =>
      num(
        one(
          writer,
          "SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ? AND status = 'pending'",
          threadId,
        )?.c,
      ),
    headCheckpoint: (threadId) => {
      const r = one(
        writer,
        "SELECT c.* FROM checkpoints c JOIN threads t ON t.head_checkpoint_id = c.id WHERE t.id = ?",
        threadId,
      );
      return r ? toCheckpoint(r) : null;
    },
    attachment: (id) => {
      const r = one(writer, "SELECT * FROM attachments WHERE id = ?", id);
      return r
        ? {
            id: str(r.id) as AttachmentRecord["id"],
            name: str(r.name),
            mime: str(r.mime),
            size: num(r.size),
            kind: str(r.kind) as AttachmentRecord["kind"],
            path: str(r.path),
            messageId: (r.message_id ?? null) as AttachmentRecord["messageId"],
          }
        : null;
    },
    themes: () =>
      all(writer, "SELECT data FROM themes ORDER BY name").map((r) => json<ThemeView>(r.data)),
    board: () => {
      const r = one(writer, "SELECT data FROM board WHERE id = 1");
      return r ? json<Board>(r.data) : null;
    },
    customModules: () => customModules(writer),
    customModule: (id) => {
      const r = one(writer, "SELECT data FROM custom_modules WHERE id = ?", id);
      return r ? moduleOf(r.data) : null;
    },
    schedule: (id) => {
      const r = one(writer, "SELECT data FROM schedules WHERE id = ?", id);
      return r ? json<ScheduleView>(r.data) : null;
    },
    projectAction: (id) => {
      const r = one(writer, "SELECT * FROM project_actions WHERE id = ?", id);
      return r ? toAction(r) : null;
    },
    projectActions: (projectId) =>
      (projectId === null
        ? all(writer, "SELECT * FROM project_actions WHERE project_id IS NULL ORDER BY sort_order")
        : all(
            writer,
            "SELECT * FROM project_actions WHERE project_id = ? ORDER BY sort_order",
            projectId,
          )
      ).map(toAction),
    instance: (id) => {
      const r = one(writer, "SELECT * FROM provider_instances WHERE id = ?", id);
      return r ? toInstance(r) : null;
    },
    instances: () =>
      all(writer, "SELECT * FROM provider_instances ORDER BY sort_order, rowid").map(toInstance),
    threadsOfInstance: (id) =>
      all(writer, "SELECT id FROM threads WHERE instance_id = ? AND deleted_at IS NULL", id).map(
        (r) => str(r.id) as ThreadId,
      ),
    recentConversation: (threadId, limit) => {
      const rows = all(
        writer,
        `SELECT * FROM (
           SELECT m.created_at AS at, 0 AS seq, 'user' AS role, m.text AS text
             FROM messages m JOIN runs r ON r.id = m.run_id
            WHERE m.thread_id = ? AND m.role = 'user' AND r.rolled_back_at IS NULL
              AND (m.steer IS NULL OR m.steer = 'delivered')
           UNION ALL
           SELECT i.started_at AS at, i.sequence AS seq, 'assistant' AS role,
                  json_extract(i.payload, '$.text') AS text
             FROM items i JOIN runs r ON r.id = i.run_id
            WHERE i.thread_id = ? AND i.kind = 'assistant-text' AND r.rolled_back_at IS NULL
         ) WHERE text IS NOT NULL AND text != '' ORDER BY at DESC, seq DESC LIMIT ?`,
        threadId,
        threadId,
        limit,
      );
      return rows
        .reverse()
        .map((r) => ({ role: str(r.role) as "user" | "assistant", text: str(r.text) }));
    },
    threadsUsingWorktree: (path) =>
      all(
        writer,
        "SELECT id FROM threads WHERE deleted_at IS NULL AND json_extract(worktree, '$.path') = ?",
        path,
      ).map((r) => str(r.id) as ThreadId),
  };

  const tx: Tx = {
    ...read,
    insertProject: (p) => insert("projects", projectColumns, p),
    updateProject: (id, patch) => update("projects", projectColumns, id, patch),
    insertThread: (t) => insert("threads", threadColumns, t),
    updateThread: (id, patch) => update("threads", threadColumns, id, patch),
    insertRun: (r) => insert("runs", runColumns, r),
    updateRun: (id, patch) => update("runs", runColumns, id, patch),
    insertMessage: (m) => insert("messages", messageColumns, m),
    updateMessage: (id, patch) => update("messages", messageColumns, id, patch),
    deleteRun: (id) => {
      run("DELETE FROM messages WHERE run_id = ?", id);
      run("DELETE FROM runs WHERE id = ?", id);
    },
    setNativeSession: (threadId, instanceId, nativeSessionId) => {
      run(
        "INSERT INTO thread_sessions (thread_id, instance_id, native_session_id) VALUES (?, ?, ?) ON CONFLICT (thread_id, instance_id) DO UPDATE SET native_session_id = excluded.native_session_id",
        threadId,
        instanceId,
        nativeSessionId,
      );
    },
    insertItem: (i) => insert("items", itemColumns, i),
    updateItem: (id, patch) => update("items", itemColumns, id, patch),
    insertAsk: (a) => insert("asks", askColumns, a),
    updateAsk: (id, patch) => update("asks", askColumns, id, patch),
    setRunNativeTurnRef: (runId, ref) => {
      run("UPDATE runs SET native_turn_ref = ? WHERE id = ?", ref, runId);
    },
    clearNativeSession: (threadId, instanceId) => {
      run(
        "DELETE FROM thread_sessions WHERE thread_id = ? AND instance_id = ?",
        threadId,
        instanceId,
      );
    },
    linkAttachment: (id, messageId) => {
      run("UPDATE attachments SET message_id = ? WHERE id = ?", messageId, id);
    },
    insertInstance: (i) => insert("provider_instances", instanceColumns, i),
    putTheme: (theme) => {
      run(
        "INSERT INTO themes (id, name, data) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, data = excluded.data",
        theme.id,
        theme.name,
        JSON.stringify(theme),
      );
    },
    putBoard: (board) => {
      run(
        "INSERT INTO board (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
        JSON.stringify(board),
      );
    },
    insertSchedule: (schedule) => {
      run(
        "INSERT INTO schedules (id, project_id, data, created_at) VALUES (?, ?, ?, ?)",
        schedule.id,
        schedule.projectId,
        JSON.stringify(schedule),
        schedule.createdAt,
      );
    },
    updateSchedule: (id, patch) => {
      const r = one(writer, "SELECT data FROM schedules WHERE id = ?", id);
      if (!r) return;
      const next = { ...json<ScheduleView>(r.data), ...patch };
      run("UPDATE schedules SET data = ? WHERE id = ?", JSON.stringify(next), id);
    },
    moveThreadSchedules: (threadId, projectId) => {
      for (const r of all(writer, "SELECT id, data FROM schedules")) {
        const schedule = json<ScheduleView>(r.data);
        if (schedule.threadId !== threadId) continue;
        run(
          "UPDATE schedules SET project_id = ?, data = ? WHERE id = ?",
          projectId,
          JSON.stringify({ ...schedule, projectId }),
          schedule.id,
        );
      }
    },
    deleteSchedule: (id) => {
      run("DELETE FROM schedules WHERE id = ?", id);
    },
    deleteTheme: (id) => {
      run("DELETE FROM themes WHERE id = ?", id);
    },
    putCustomModule: (module) => {
      run(
        "INSERT INTO custom_modules (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data",
        module.id,
        JSON.stringify(module),
      );
    },
    renameCustomModule: (id, name, at) => {
      const r = one(writer, "SELECT data FROM custom_modules WHERE id = ?", id);
      if (!r) return;
      const next = { ...moduleOf(r.data), name, updatedAt: at };
      run("UPDATE custom_modules SET data = ? WHERE id = ?", JSON.stringify(next), id);
    },
    deleteCustomModule: (id) => {
      run("DELETE FROM custom_modules WHERE id = ?", id);
      run("DELETE FROM module_data WHERE module_id = ?", id);
    },
    insertProjectAction: (a) => insert("project_actions", actionColumns, a),
    updateProjectAction: (id, patch) => update("project_actions", actionColumns, id, patch),
    deleteProjectAction: (id) => {
      run("DELETE FROM project_actions WHERE id = ?", id);
    },
    updateInstance: (id, patch) => update("provider_instances", instanceColumns, id, patch),
    deleteInstance: (id) => {
      run("DELETE FROM provider_instances WHERE id = ?", id);
    },
    insertCheckpoint: (c) => insert("checkpoints", checkpointColumns, c),
    updateCheckpoint: (id, patch) => update("checkpoints", checkpointColumns, id, patch),
    setHeadCheckpoint: (threadId, checkpointId) => {
      run("UPDATE threads SET head_checkpoint_id = ? WHERE id = ?", checkpointId, threadId);
    },
    markThreadDeleted: (threadId, at) => {
      run("UPDATE threads SET deleted_at = ?, updated_at = ? WHERE id = ?", at, at, threadId);
      // Queued work leaves with the thread; nothing may start it later.
      run(
        "UPDATE jobs SET status = 'retired', last_error = 'thread deleted' WHERE thread_id = ? AND status = 'pending' AND type IN ('turn-start', 'turn-steer', 'checkpoint-capture', 'rollback', 'worktree-create')",
        threadId,
      );
    },
    receipt: (commandId) => {
      const r = one(writer, "SELECT result FROM receipts WHERE command_id = ?", commandId);
      return r ? json<CommandResult>(r.result) : null;
    },
    putReceipt: (commandId, result, at) => {
      run(
        "INSERT INTO receipts (command_id, result, created_at) VALUES (?, ?, ?)",
        commandId,
        JSON.stringify(result),
        at,
      );
    },
    appendEvent: (e: NewEventRecord) => {
      const sequence =
        num(one(writer, "SELECT COALESCE(MAX(sequence), 0) AS m FROM events")?.m) + 1;
      run(
        "INSERT INTO events (sequence, type, schema_version, occurred_at, command_id, project_id, thread_id, run_id, payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        sequence,
        e.type,
        e.schemaVersion,
        e.occurredAt,
        e.commandId ?? null,
        e.projectId ?? null,
        e.threadId ?? null,
        e.runId ?? null,
        JSON.stringify(e.payload),
      );
      return {
        sequence,
        type: e.type,
        schemaVersion: e.schemaVersion,
        occurredAt: e.occurredAt,
        ...(e.commandId ? { commandId: e.commandId } : {}),
        ...(e.projectId ? { projectId: e.projectId } : {}),
        ...(e.threadId ? { threadId: e.threadId } : {}),
        ...(e.runId ? { runId: e.runId } : {}),
        payload: e.payload,
      };
    },
    insertJob: (job: NewJob, at: number) => {
      run(
        "INSERT INTO jobs (id, thread_id, type, payload, status, attempts, next_run_at, created_at) VALUES (?, ?, ?, ?, 'pending', 0, ?, ?)",
        job.id,
        job.threadId,
        job.type,
        JSON.stringify(job.payload),
        job.runAt ?? at,
        at,
      );
    },
  };

  function readTransaction<T>(fn: () => T): T {
    if (reader === writer) return fn();
    reader.exec("BEGIN");
    try {
      return fn();
    } finally {
      reader.exec("COMMIT");
    }
  }
  const maxSequence = (db: DatabaseSync) =>
    num(one(db, "SELECT COALESCE(MAX(sequence), 0) AS m FROM events")?.m);

  return {
    read,
    transaction(fn) {
      writer.exec("BEGIN IMMEDIATE");
      try {
        const result = fn(tx);
        writer.exec("COMMIT");
        return result;
      } catch (error) {
        writer.exec("ROLLBACK");
        throw error;
      }
    },

    pending: (limit) =>
      all(
        writer,
        "SELECT * FROM jobs WHERE status = 'pending' ORDER BY created_at, rowid LIMIT ?",
        limit,
      ).map(toJob),
    markRunning: (id, _at) => {
      run("UPDATE jobs SET status = 'running', attempts = attempts + 1 WHERE id = ?", id);
    },
    markDone: (id, _at) => {
      run("UPDATE jobs SET status = 'done' WHERE id = ?", id);
    },
    markRetry: (id, nextRunAt, error) => {
      run(
        "UPDATE jobs SET status = 'pending', next_run_at = ?, last_error = ? WHERE id = ?",
        nextRunAt,
        error,
        id,
      );
    },
    markFailed: (id, error) => {
      run("UPDATE jobs SET status = 'failed', last_error = ? WHERE id = ?", error, id);
    },
    resetRunning: () =>
      Number(run("UPDATE jobs SET status = 'pending' WHERE status = 'running'").changes),

    shellSnapshot: () =>
      readTransaction(() => ({
        sequence: maxSequence(reader),
        projects: all(reader, "SELECT * FROM projects WHERE removed_at IS NULL ORDER BY sort_order")
          .map(toProject)
          .map(toProjectView),
        threads: all(
          reader,
          `SELECT t.* FROM threads t JOIN projects p ON p.id = t.project_id
           WHERE t.archived_at IS NULL AND t.deleted_at IS NULL AND p.removed_at IS NULL
           ORDER BY t.last_activity_at DESC`,
        ).map(toThread),
        instances: all(reader, "SELECT * FROM provider_instances ORDER BY sort_order, rowid").map(
          toInstance,
        ),
        actions: all(
          reader,
          `SELECT a.* FROM project_actions a LEFT JOIN projects p ON p.id = a.project_id
           WHERE a.project_id IS NULL OR p.removed_at IS NULL ORDER BY a.sort_order`,
        ).map(toAction),
        themes: all(reader, "SELECT data FROM themes ORDER BY name").map((r) =>
          json<ThemeView>(r.data),
        ),
        schedules: all(
          reader,
          `SELECT s.data FROM schedules s JOIN projects p ON p.id = s.project_id
           WHERE p.removed_at IS NULL ORDER BY s.created_at`,
        ).map((r) => json<ScheduleView>(r.data)),
        board: ((r) => (r ? json<Board>(r.data) : null))(
          one(reader, "SELECT data FROM board WHERE id = 1"),
        ),
        modules: customModules(reader),
      })),
    projectThreadsWithCheckpoints: (projectId) =>
      all(
        writer,
        "SELECT DISTINCT c.thread_id AS id FROM checkpoints c JOIN threads t ON t.id = c.thread_id WHERE t.project_id = ? AND c.commit_hash IS NOT NULL",
        projectId,
      ).map((r) => str(r.id) as ThreadId),
    hasInstanceEvents: () =>
      one(writer, "SELECT 1 AS ok FROM events WHERE type LIKE 'instance.%' LIMIT 1") !== undefined,

    threadSnapshot: (threadId) =>
      readTransaction(() => {
        const t = one(
          reader,
          "SELECT * FROM threads WHERE id = ? AND deleted_at IS NULL",
          threadId,
        );
        if (!t) return null;
        const runs = all(
          reader,
          "SELECT * FROM runs WHERE thread_id = ? ORDER BY ordinal DESC LIMIT ?",
          threadId,
          snapshotRuns + 1,
        ).map(toRun);
        const hasOlderRuns = runs.length > snapshotRuns;
        const window = runs.slice(0, snapshotRuns).reverse();
        const firstOrdinal = window[0]?.ordinal ?? 0;
        const messages = all(
          reader,
          "SELECT m.* FROM messages m JOIN runs r ON r.id = m.run_id WHERE m.thread_id = ? AND r.ordinal >= ? ORDER BY m.created_at, m.rowid",
          threadId,
          firstOrdinal,
        ).map(toMessage);
        const items = all(
          reader,
          `SELECT * FROM (SELECT i.* FROM items i JOIN runs r ON r.id = i.run_id
             WHERE i.thread_id = ? AND r.ordinal >= ? ORDER BY i.sequence DESC LIMIT ?)
           ORDER BY sequence`,
          threadId,
          firstOrdinal,
          snapshotItems + 1,
        ).map(toItem);
        const hasOlderItems = items.length > snapshotItems;
        const asks = all(
          reader,
          `SELECT a.* FROM asks a JOIN runs r ON r.id = a.run_id
           WHERE a.thread_id = ? AND (r.ordinal >= ? OR a.status = 'open') ORDER BY a.created_at`,
          threadId,
          firstOrdinal,
        ).map(toAsk);
        return {
          sequence: maxSequence(reader),
          data: {
            thread: toThread(t),
            runs: window,
            messages,
            items: (hasOlderItems ? items.slice(1) : items).map(toItemView),
            asks: asks.map(toAskView),
            checkpoints: all(
              reader,
              "SELECT * FROM checkpoints WHERE thread_id = ? ORDER BY created_at, rowid",
              threadId,
            )
              .map(toCheckpoint)
              .map(toCheckpointView),
            hasOlder: hasOlderRuns || hasOlderItems,
          },
        };
      }),

    eventsAfter: (sequence, limit) => {
      const oldest = one(reader, "SELECT MIN(sequence) AS m FROM events");
      const min = oldest?.m === null || oldest?.m === undefined ? null : num(oldest.m);
      if (min !== null && min > sequence + 1) return null;
      return all(
        reader,
        "SELECT * FROM events WHERE sequence > ? ORDER BY sequence LIMIT ?",
        sequence,
        limit,
      ).map(toEvent);
    },

    historyPage: (threadId, beforeOrdinal, limit) =>
      readTransaction(() => {
        const runs = all(
          reader,
          "SELECT * FROM runs WHERE thread_id = ? AND ordinal < ? ORDER BY ordinal DESC LIMIT ?",
          threadId,
          beforeOrdinal,
          limit + 1,
        ).map(toRun);
        const page = runs.slice(0, limit).reverse();
        const ids = page.map((r) => r.id);
        const inRuns = (table: string, order: string) =>
          ids.length === 0
            ? []
            : all(
                reader,
                `SELECT * FROM ${table} WHERE run_id IN (${ids.map(() => "?").join(", ")}) ORDER BY ${order}`,
                ...ids,
              );
        return {
          runs: page,
          messages: inRuns("messages", "created_at, rowid").map(toMessage),
          items: inRuns("items", "sequence").map(toItem).map(toItemView),
          asks: inRuns("asks", "created_at").map(toAsk).map(toAskView),
          hasMore: runs.length > limit,
        };
      }),
    recoverJobs: (retireTypes) => {
      const placeholders = retireTypes.map(() => "?").join(", ");
      const retired =
        retireTypes.length === 0
          ? 0
          : Number(
              run(
                `UPDATE jobs SET status = 'retired', last_error = 'provider process lost' WHERE status = 'running' AND type IN (${placeholders})`,
                ...retireTypes,
              ).changes,
            );
      const pending = Number(
        run("UPDATE jobs SET status = 'pending' WHERE status = 'running'").changes,
      );
      return { pending, retired };
    },
    recordProcess: (pid, spawnedAt, kind) => {
      run(
        "INSERT OR REPLACE INTO processes (pid, spawned_at, kind) VALUES (?, ?, ?)",
        pid,
        spawnedAt,
        kind,
      );
    },
    forgetProcess: (pid, spawnedAt) => {
      run("DELETE FROM processes WHERE pid = ? AND spawned_at = ?", pid, spawnedAt);
    },
    recordedProcesses: () =>
      all(writer, "SELECT * FROM processes").map((r) => ({
        pid: num(r.pid),
        spawnedAt: num(r.spawned_at),
        kind: str(r.kind),
      })),
    clearProcesses: () => {
      run("DELETE FROM processes");
    },
    hookApproved: (repoKey, digest) =>
      one(
        writer,
        "SELECT 1 AS ok FROM hook_approvals WHERE repo_key = ? AND digest = ?",
        repoKey,
        digest,
      ) !== undefined,
    approveHooks: (repoKey, digest, at) => {
      run(
        "INSERT OR REPLACE INTO hook_approvals (repo_key, digest, approved_at) VALUES (?, ?, ?)",
        repoKey,
        digest,
        at,
      );
    },
    mcpCalls: (projectId, now) => {
      const calls = `FROM items i
           JOIN threads t ON t.id = i.thread_id
           LEFT JOIN provider_instances p ON p.id = t.instance_id
          WHERE t.project_id = ? AND i.kind = 'tool-call'
            AND (json_extract(i.payload, '$.name') LIKE 'mcp\\_\\_%' ESCAPE '\\'
              OR (p.kind = 'codex' AND json_extract(i.payload, '$.name') LIKE '%: %'))`;
      const name = `json_extract(i.payload, '$.name') AS name, COALESCE(p.kind = 'codex', 0) AS codex`;
      const since = now - MCP_HOURS * 3600_000;
      // Each call of the last day lands in its hour, the oldest hour first.
      const hours = new Map<string, number[]>();
      for (const row of all(
        reader,
        `SELECT ${name}, MIN(CAST((i.started_at - ?) / 3600000 AS INTEGER), ${MCP_HOURS - 1}) AS hour,
                COUNT(*) AS count
           ${calls} AND i.started_at >= ?
          GROUP BY 1, 2, 3`,
        since,
        projectId,
        since,
      )) {
        const key = `${Number(row.codex)}:${String(row.name)}`;
        const list = hours.get(key) ?? new Array<number>(MCP_HOURS).fill(0);
        list[Number(row.hour)] = Number(row.count);
        hours.set(key, list);
      }
      return all(
        reader,
        `SELECT ${name}, COUNT(*) AS count, SUM(i.status = 'failed') AS failed,
                MAX(i.started_at) AS last
           ${calls}
          GROUP BY 1, 2
          ORDER BY count DESC, name
          LIMIT 500`,
        projectId,
      ).map((row) => ({
        name: String(row.name),
        codex: Number(row.codex) === 1,
        count: Number(row.count),
        failed: Number(row.failed),
        last: Number(row.last),
        hours:
          hours.get(`${Number(row.codex)}:${String(row.name)}`) ??
          new Array<number>(MCP_HOURS).fill(0),
      }));
    },
    usageRuns: (since) =>
      all(
        reader,
        `SELECT DISTINCT s.native_session_id AS session, r.started_at AS started_at,
                r.ended_at AS ended_at,
                COALESCE(json_extract(i.payload, '$.instanceId'), t.instance_id) AS instance_id
           FROM runs r
           JOIN threads t ON t.id = r.thread_id
           JOIN thread_sessions s ON s.thread_id = r.thread_id
           JOIN items i ON i.run_id = r.id AND i.kind = 'usage'
          WHERE r.started_at IS NOT NULL AND r.started_at >= ?`,
        since,
      ).map((row) => ({
        session: String(row.session),
        startedAt: Number(row.started_at),
        endedAt: row.ended_at === null ? null : Number(row.ended_at),
        instanceId: String(row.instance_id),
      })),
    moduleData: (id) =>
      Object.fromEntries(
        all(
          reader,
          "SELECT key, value FROM module_data WHERE module_id = ? ORDER BY rowid",
          id,
        ).map((r) => [String(r.key), String(r.value)]),
      ),
    setModuleData: (id, key, value) => {
      if (value === null) run("DELETE FROM module_data WHERE module_id = ? AND key = ?", id, key);
      else {
        run(
          "INSERT INTO module_data (module_id, key, value) VALUES (?, ?, ?) ON CONFLICT(module_id, key) DO UPDATE SET value = excluded.value",
          id,
          key,
          value,
        );
      }
    },
    artifactItems: (threadId) =>
      all(
        writer,
        `SELECT i.payload AS payload, i.started_at AS at, r.rolled_back_at AS rolled_back
           FROM items i JOIN runs r ON r.id = i.run_id
          WHERE i.thread_id = ? AND i.kind = 'page'
            AND json_extract(i.payload, '$.artifact') IS NOT NULL
          ORDER BY i.sequence`,
        threadId,
      ).map((row) => ({
        payload: String(row.payload),
        at: Number(row.at),
        rolledBack: row.rolled_back !== null,
      })),
    usageRows: (since) =>
      all(
        reader,
        `SELECT i.started_at AS at, t.id AS thread_id,
                COALESCE(json_extract(i.payload, '$.instanceId'), t.instance_id) AS instance_id,
                t.model_selection AS selection, i.payload AS payload
           FROM items i JOIN threads t ON t.id = i.thread_id
          WHERE i.kind = 'usage' AND i.started_at >= ?
          ORDER BY i.started_at`,
        since,
      ).map((row) => {
        let threadModel: string | null = null;
        try {
          const selection = JSON.parse(String(row.selection ?? "null")) as {
            model?: unknown;
          } | null;
          if (typeof selection?.model === "string") threadModel = selection.model;
        } catch {
          // A selection that cannot be read leaves the model unknown.
        }
        return {
          at: Number(row.at),
          threadId: String(row.thread_id),
          instanceId: String(row.instance_id),
          threadModel,
          payload: String(row.payload),
        };
      }),
    unsettledStartedRuns: () =>
      all(writer, "SELECT * FROM runs WHERE status IN ('starting', 'running', 'waiting')").map(
        toRun,
      ),
    leftRunning: () =>
      all(
        writer,
        `SELECT i.run_id, i.native_ref, r.attempt FROM items i JOIN runs r ON r.id = i.run_id
         WHERE i.kind = 'subagent' AND i.status = 'stopped' AND i.native_ref IS NOT NULL
           AND json_extract(i.payload, '$.leftRunning') = 1`,
      ).map((r) => ({
        runId: str(r.run_id) as RunId,
        attempt: Number(r.attempt),
        nativeRef: str(r.native_ref),
      })),
  };
}
