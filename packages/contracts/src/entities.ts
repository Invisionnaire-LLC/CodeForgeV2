import { z } from "zod";
import { Board } from "./board.ts";
import {
  AskKind,
  AskStatus,
  EpochMs,
  InteractionMode,
  ItemKind,
  ItemStatus,
  RunAuthor,
  RunStartup,
  RunStatus,
  RuntimeMode,
  ThreadStatus,
} from "./domain.ts";
import { ErrorCode } from "./errors.ts";
import {
  AskId,
  AttachmentId,
  CheckpointId,
  InstanceId,
  ItemId,
  MessageId,
  ProjectActionId,
  ProjectId,
  RunId,
  ScheduleId,
  ThreadId,
} from "./ids.ts";

/** Entity shapes as clients see them (the wire projection of the current-state tables). */

/** A model for new threads: an account, and its model and effort (null: the provider's default). */
export const ModelDefault = z.object({
  instanceId: InstanceId,
  model: z.string().min(1).nullable(),
  effort: z.string().min(1).nullable(),
});
export type ModelDefault = z.infer<typeof ModelDefault>;

/** Where a new thread works: the project folder, or a new worktree of its own. */
export const StartIn = z.enum(["project", "worktree"]);
export type StartIn = z.infer<typeof StartIn>;

/**
 * A project's own defaults for new threads; each null uses the server's. The account is the
 * project's `defaultInstanceId`, and the model and effort apply to it.
 */
export const ProjectThreadDefaults = z.object({
  model: z.string().min(1).nullable(),
  effort: z.string().min(1).nullable(),
  runtimeMode: RuntimeMode.nullable(),
  startIn: StartIn.nullable(),
});
export type ProjectThreadDefaults = z.infer<typeof ProjectThreadDefaults>;

export const ProjectView = z.object({
  id: ProjectId,
  name: z.string(),
  /** Absolute path on the environment; shown as-is. */
  rootPath: z.string(),
  sortOrder: z.number().int(),
  /** The account new threads here use, over each client's own default (05). */
  defaultInstanceId: InstanceId.nullable().default(null),
  /** The module board its threads show; null is the default board (decision 182). */
  board: Board.nullable().default(null),
  /** Its own defaults for new threads; null uses the server's throughout. */
  threadDefaults: ProjectThreadDefaults.nullable().default(null),
  createdAt: EpochMs,
  updatedAt: EpochMs,
});
export type ProjectView = z.infer<typeof ProjectView>;

/** The color tokens a theme sets (10, themes): CSS variables the whole UI is drawn with. */
export const THEME_TOKENS = [
  "bg",
  "card",
  "card-border",
  "text",
  "text-muted",
  "hover",
  "active",
  "accent",
  "accent-text",
  "user-bubble",
  "danger",
  "danger-soft",
  "warning",
  "success",
  "idle",
  "focus",
] as const;
const HexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const ThemeTokens = z.record(z.enum(THEME_TOKENS), HexColor);
export type ThemeTokens = z.infer<typeof ThemeTokens>;

/** An installed theme, shared by every client of the environment; each picks its own (10). */
export const ThemeView = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  name: z.string().min(1).max(80),
  /** One mode or both; a one-mode theme switches the app to that mode. */
  light: ThemeTokens.nullable(),
  dark: ThemeTokens.nullable(),
  customCss: z.string().max(100_000),
  source: z.enum(["codeforge", "vscode"]),
});
export type ThemeView = z.infer<typeof ThemeView>;

export const ProjectActionIcon = z.enum(["play", "test", "lint", "configure", "build", "debug"]);
export type ProjectActionIcon = z.infer<typeof ProjectActionIcon>;

/** A saved shell command run with one click, for every project (global) or one (03, 07). */
export const ProjectActionView = z.object({
  id: ProjectActionId,
  /** Null for a global action. */
  projectId: ProjectId.nullable(),
  label: z.string(),
  command: z.string(),
  icon: ProjectActionIcon,
  sortOrder: z.number().int(),
  runOnWorktreeCreate: z.boolean(),
  runOnSettle: z.boolean(),
  stopOnSettle: z.boolean(),
  background: z.boolean(),
  previewUrl: z.string().nullable(),
  openPreviewOnRun: z.boolean(),
});
export type ProjectActionView = z.infer<typeof ProjectActionView>;

/** Wall-clock time of day, 24-hour "HH:MM". */
export const TimeOfDay = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** An IANA time zone the runtime knows, such as "Europe/Paris". */
export const TimeZone = z
  .string()
  .min(1)
  .max(64)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, "unknown time zone");

/** When a scheduled task runs (M8). Days are 0 (Sunday) to 6, in the schedule's time zone. */
export const ScheduleRecurrence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), at: EpochMs }),
  z.object({ kind: z.literal("interval"), everyMinutes: z.number().int().min(5).max(43_200) }),
  z.object({
    kind: z.literal("daily"),
    time: TimeOfDay,
    days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  }),
]);
export type ScheduleRecurrence = z.infer<typeof ScheduleRecurrence>;

/**
 * A prompt sent on a schedule (M8): into one thread, or into a new thread of the project each
 * time. Shared by every client; it runs on the server whether or not a client is open.
 */
export const ScheduleView = z.object({
  id: ScheduleId,
  projectId: ProjectId,
  label: z.string(),
  prompt: z.string(),
  recurrence: ScheduleRecurrence,
  timeZone: z.string(),
  /** Null: a new thread each time. */
  threadId: ThreadId.nullable(),
  /** The account for new threads; null: the project's default, as for any new thread. */
  instanceId: InstanceId.nullable(),
  enabled: z.boolean(),
  /** Null when disabled or when a one-time schedule has run. */
  nextRunAt: EpochMs.nullable(),
  lastRunAt: EpochMs.nullable(),
  /** The thread the last run went to. */
  lastThreadId: ThreadId.nullable(),
  /** Why the last run could not start; null when it did. */
  lastError: ErrorCode.nullable(),
  createdAt: EpochMs,
});
export type ScheduleView = z.infer<typeof ScheduleView>;

/** The model a thread uses; `model: null` is the provider's default ("default" is never sent). */
export const ModelSelection = z.object({
  model: z.string().min(1).nullable(),
  effort: z.string().min(1).nullable().default(null),
  /** An agent's own session mode (ACP), passed on as offered; null keeps the agent's default. */
  agentMode: z.string().min(1).nullable().default(null),
});
export type ModelSelection = z.infer<typeof ModelSelection>;

/** How full the provider's context window is, as last reported. */
export const ContextUsage = z.object({
  used: z.number().int().nonnegative(),
  limit: z.number().int().positive().nullable(),
});
export type ContextUsage = z.infer<typeof ContextUsage>;

/** A thread bound to its own git worktree and branch, created next to the project (07). */
export const ThreadWorktree = z.object({
  /** Absolute path; empty until the worktree exists. */
  path: z.string(),
  branch: z.string(),
  state: z.enum(["creating", "ready", "failed"]),
  error: z.string().optional(),
});
export type ThreadWorktree = z.infer<typeof ThreadWorktree>;

export const ThreadView = z.object({
  id: ThreadId,
  projectId: ProjectId,
  title: z.string(),
  instanceId: InstanceId,
  runtimeMode: RuntimeMode,
  interactionMode: InteractionMode,
  status: ThreadStatus,
  archivedAt: EpochMs.nullable(),
  pinned: z.boolean(),
  /**
   * When the user put the thread away as done; null while it is in the main list. The user's next
   * message brings it back (decision 214). This is the thread's own state, not a run's.
   */
  settledAt: EpochMs.nullable().default(null),
  /** After a Stop or a recovery, queued runs wait until the user resumes the queue. */
  queuePaused: z.boolean(),
  worktree: ThreadWorktree.nullable(),
  modelSelection: ModelSelection.default({ model: null, effort: null, agentMode: null }),
  context: ContextUsage.nullable().default(null),
  /**
   * The next turn starts a fresh provider conversation seeded with a summary of the thread, because
   * the account changed or the old conversation could not be resumed (05 rule 15).
   */
  handoffPending: z.boolean().default(false),
  /** The page the thread's preview panel shows (M8, built-in preview); null for none. */
  previewUrl: z.string().nullable().default(null),
  /** Where the title came from: the placeholder, generated from the conversation, or the user. */
  titleSource: z.enum(["default", "auto", "user"]).default("default"),
  /** When something last needed the user's eyes: a run settled or an ask opened (03, unread). */
  attentionAt: EpochMs.nullable().default(null),
  /** When a client last showed the thread to the user; unread while before `attentionAt`. */
  lastReadAt: EpochMs.nullable().default(null),
  lastActivityAt: EpochMs,
  createdAt: EpochMs,
  updatedAt: EpochMs,
});
export type ThreadView = z.infer<typeof ThreadView>;

export const RunFailure = z.object({
  code: ErrorCode,
  message: z.string(),
  resetAt: EpochMs.optional(),
});
export type RunFailure = z.infer<typeof RunFailure>;

export const RunView = z.object({
  id: RunId,
  threadId: ThreadId,
  ordinal: z.number().int().positive(),
  author: RunAuthor,
  userMessageId: MessageId.nullable(),
  status: RunStatus,
  attempt: z.number().int().nonnegative(),
  startedAt: EpochMs.nullable(),
  endedAt: EpochMs.nullable(),
  failure: RunFailure.nullable(),
  /** Set once a Stop is accepted: the run then ends interrupted, whatever the provider reports. */
  stopRequestedAt: EpochMs.nullable(),
  /** Times this run was continued after its process was lost (capped). */
  recoveries: z.number().int().nonnegative(),
  /** The workspace snapshot taken after the run's provider turn ended (07). */
  checkpointState: z.enum(["none", "pending", "captured", "failed"]),
  /** Set when a rollback removed this run from the conversation; the run stays, hidden. */
  rolledBackAt: EpochMs.nullable(),
  /** A usage-limited run the user chose to retry once the limit resets (05 rule 17). */
  retryAt: EpochMs.nullable().default(null),
  /** The step the provider reported before its first output; read only while the run is running. */
  startup: RunStartup.nullable().default(null),
  createdAt: EpochMs,
});
export type RunView = z.infer<typeof RunView>;

export const SkippedFile = z.object({
  path: z.string(),
  reason: z.enum(["too-large", "unreadable", "nested-repo"]),
});
export type SkippedFile = z.infer<typeof SkippedFile>;

/** A snapshot of the thread's workspace: before its first run (baseline) or after a run. */
export const CheckpointView = z.object({
  id: CheckpointId,
  threadId: ThreadId,
  /** Null for the baseline. */
  runId: RunId.nullable(),
  status: z.enum(["pending", "captured", "failed", "unavailable"]),
  skipped: z.array(SkippedFile),
  error: z.string().nullable(),
  createdAt: EpochMs,
});
export type CheckpointView = z.infer<typeof CheckpointView>;

export const MessageRole = z.enum(["user", "assistant", "system-notice"]);
export type MessageRole = z.infer<typeof MessageRole>;

/** A file the user attached, stored in the data directory (never in the project, 05 rule 12). */
export const AttachmentRef = z.object({
  id: AttachmentId,
  name: z.string(),
  mime: z.string(),
  size: z.number().int().nonnegative(),
  kind: z.enum(["image", "file"]),
});
export type AttachmentRef = z.infer<typeof AttachmentRef>;

/** What can be attached (S18): checked on the client before upload and on the server while streaming. */
export const ATTACHMENT_LIMITS = {
  imageBytes: 5 * 1024 * 1024,
  fileBytes: 20 * 1024 * 1024,
  perMessage: 10,
  imageTypes: ["image/png", "image/jpeg", "image/gif", "image/webp"],
  /** Text-like files by extension; the agent reads them from their path. */
  fileExtensions: [
    ".txt",
    ".md",
    ".json",
    ".csv",
    ".log",
    ".yaml",
    ".yml",
    ".toml",
    ".xml",
    ".html",
    ".css",
    ".js",
    ".jsx",
    ".ts",
    ".tsx",
    ".py",
    ".rs",
    ".go",
    ".java",
    ".kt",
    ".c",
    ".h",
    ".cpp",
    ".cs",
    ".rb",
    ".php",
    ".sh",
    ".ps1",
    ".sql",
    ".diff",
    ".patch",
    ".pdf",
  ],
} as const;

/** Whether a file may be attached, by name and type; null when it may. */
export function attachmentProblem(
  name: string,
  mime: string,
  size: number,
): "attachment_type_unsupported" | "payload_too_large" | null {
  const isImage = (ATTACHMENT_LIMITS.imageTypes as readonly string[]).includes(mime);
  const ext = name.toLowerCase().match(/\.[a-z0-9]+$/)?.[0] ?? "";
  const isFile = (ATTACHMENT_LIMITS.fileExtensions as readonly string[]).includes(ext);
  if (!isImage && !isFile) return "attachment_type_unsupported";
  if (size > (isImage ? ATTACHMENT_LIMITS.imageBytes : ATTACHMENT_LIMITS.fileBytes)) {
    return "payload_too_large";
  }
  return null;
}

export const MessageView = z.object({
  id: MessageId,
  threadId: ThreadId,
  runId: RunId,
  role: MessageRole,
  text: z.string(),
  /** Set for a message sent into a running turn. */
  steer: z.enum(["pending", "delivered", "requeued"]).nullable(),
  attachments: z.array(AttachmentRef).default([]),
  createdAt: EpochMs,
});
export type MessageView = z.infer<typeof MessageView>;

/** Payload shape depends on `kind` (14, item kinds); renderers fall back for unknown kinds. */
export const ItemPayload = z.record(z.string(), z.unknown());
export type ItemPayload = z.infer<typeof ItemPayload>;

export const ItemView = z.object({
  id: ItemId,
  threadId: ThreadId,
  runId: RunId,
  /** Stable and monotonic per thread. */
  sequence: z.number().int().positive(),
  kind: ItemKind,
  status: ItemStatus,
  startedAt: EpochMs,
  endedAt: EpochMs.nullable(),
  payload: ItemPayload,
  /** The subagent item this one belongs to; null for the main agent's own work (05 rule 14). */
  parentItemId: ItemId.nullable().default(null),
});
export type ItemView = z.infer<typeof ItemView>;

/** An option as the provider offers it; `id` is passed back to the provider unchanged. */
export const AskOption = z.object({
  id: z.string().min(1),
  label: z.string(),
  description: z.string().optional(),
  /** How the UI styles it; never changes what is sent. */
  tone: z.enum(["approve", "approve-always", "deny", "neutral"]).default("neutral"),
});
export type AskOption = z.infer<typeof AskOption>;

export const AskQuestion = z.object({
  question: z.string(),
  header: z.string().optional(),
  multiSelect: z.boolean().default(false),
  options: z.array(z.object({ label: z.string(), description: z.string().optional() })),
  /** Whether a free-text answer is accepted besides the options. */
  allowOther: z.boolean().default(true),
});
export type AskQuestion = z.infer<typeof AskQuestion>;

/** What the agent wants to do, shown exactly in the approval card. */
export const AskDetail = z.object({
  toolName: z.string().optional(),
  command: z.string().optional(),
  path: z.string().optional(),
  /** Text diff or file content preview, already bounded in size. */
  preview: z.string().optional(),
});
export type AskDetail = z.infer<typeof AskDetail>;

export const AskAnswer = z.union([
  z.object({ optionId: z.string().min(1) }),
  /** One answer per question, keyed by the question text. */
  z.object({ answers: z.record(z.string(), z.string()) }),
  z.object({ decline: z.object({ feedback: z.string().max(4000).optional() }) }),
]);
export type AskAnswer = z.infer<typeof AskAnswer>;

export const AskView = z.object({
  id: AskId,
  threadId: ThreadId,
  runId: RunId,
  kind: AskKind,
  prompt: z.string(),
  detail: AskDetail,
  options: z.array(AskOption),
  questions: z.array(AskQuestion),
  status: AskStatus,
  answer: AskAnswer.nullable(),
  createdAt: EpochMs,
  resolvedAt: EpochMs.nullable(),
});
export type AskView = z.infer<typeof AskView>;

/** A model as a provider offers it; `id` is passed to the provider unchanged. */
export const CatalogModel = z.object({
  id: z.string().min(1),
  label: z.string(),
  isDefault: z.boolean().default(false),
  /** Reasoning effort levels the model accepts; empty when it has none to choose. */
  efforts: z.array(z.string()).default([]),
  defaultEffort: z.string().nullable().default(null),
});
export type CatalogModel = z.infer<typeof CatalogModel>;

/** A session mode an agent defines and enforces itself (ACP session modes). */
export const AgentMode = z.object({
  id: z.string().min(1),
  label: z.string(),
  description: z.string().default(""),
});
export type AgentMode = z.infer<typeof AgentMode>;

export const ModelCatalog = z.object({
  models: z.array(CatalogModel),
  /** The agent's own modes; empty for accounts without them. */
  agentModes: z.array(AgentMode).default([]),
  /** The mode a new session starts in, as the agent reported it. */
  defaultAgentMode: z.string().nullable().default(null),
  /** `bundled`: the shipped manifest; `provider`: read from the installed CLI. */
  source: z.enum(["bundled", "provider"]),
  updatedAt: EpochMs,
});
export type ModelCatalog = z.infer<typeof ModelCatalog>;

export const InstanceCapabilities = z.object({
  resume: z.boolean(),
  steer: z.boolean(),
  rollback: z.enum(["none", "conversation"]),
  runtimeModes: z.array(RuntimeMode),
  /** The model can change between turns without a new session. */
  liveModelChange: z.boolean().default(false),
  /** Token usage and context window size are reported. */
  usage: z.boolean().default(false),
  /** What a message may carry to this provider. */
  attachments: z
    .object({ images: z.boolean(), files: z.boolean() })
    .default({ images: false, files: false }),
  /** A conversation rollback may reach back past a compaction (04, compaction). */
  rollbackPastCompaction: z.boolean().default(false),
});
export type InstanceCapabilities = z.infer<typeof InstanceCapabilities>;

export const AuthState = z.enum(["unknown", "ok", "needs-login"]);
export type AuthState = z.infer<typeof AuthState>;

/** A configured provider (an "account"), as the shell lists it. */
export const AccentColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);

/** The line icons an account's mark may be, by name (decision 251). */
export const ACCOUNT_ICONS = [
  "briefcase",
  "house",
  "user",
  "users",
  "building",
  "graduation-cap",
  "flask",
  "rocket",
  "star",
  "heart",
  "zap",
  "flame",
  "leaf",
  "sun",
  "moon",
  "cloud",
  "code",
  "terminal",
  "bug",
  "shield",
  "globe",
  "gamepad",
  "music",
  "coffee",
] as const;
export type AccountIconName = (typeof ACCOUNT_ICONS)[number];

const graphemes = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;

/**
 * What sits on the corner of an account's logo (decision 251): one or two letters, one emoji, an
 * icon from the set, or an image the server keeps under the name of its own SHA-256.
 */
export const AccountMark = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("letters"), text: z.string().regex(/^[\p{L}\p{N}]{1,2}$/u) }),
  z.object({
    kind: z.literal("emoji"),
    text: z
      .string()
      .max(32)
      .refine(
        (text) =>
          graphemes(text) === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text),
        "One emoji.",
      ),
  }),
  z.object({ kind: z.literal("icon"), name: z.enum(ACCOUNT_ICONS) }),
  z.object({
    kind: z.literal("image"),
    file: z.string().regex(/^[0-9a-f]{64}\.(png|jpg|webp|gif)$/),
  }),
]);
export type AccountMark = z.infer<typeof AccountMark>;

/**
 * A provider's usage window for an account (five-hour, weekly…), as the provider reports it. A
 * window whose reset time has passed is stale and never shown (05 rule 17).
 */
export const UsageLimit = z.object({
  id: z.string(),
  /** The window's length in minutes, when known; clients name it ("5-hour", "Weekly"). */
  windowMinutes: z.number().int().positive().nullable(),
  /** Null when the provider says only whether the limit is reached. */
  usedPercent: z.number().min(0).max(100).nullable(),
  exceeded: z.boolean(),
  resetAt: EpochMs.nullable(),
});
export type UsageLimit = z.infer<typeof UsageLimit>;

/** A claude.ai connector's state, as the CLI reports it (decision 272). */
export const ConnectorStatus = z.enum(["connected", "needs-auth", "pending", "failed", "disabled"]);
export type ConnectorStatus = z.infer<typeof ConnectorStatus>;
const ConnectorName = z.string().min(1).max(200);
/** Only a connector's name and state are kept: no URL, tools or token. */
export const Connector = z.object({ name: ConnectorName, status: ConnectorStatus });
export type Connector = z.infer<typeof Connector>;
/** The connectors the user turned off for an account; every other one is on. */
export const ConnectorsOff = z.object({
  all: z.boolean(),
  names: z.array(ConnectorName).max(100),
});
export type ConnectorsOff = z.infer<typeof ConnectorsOff>;
export const NO_CONNECTORS_OFF: ConnectorsOff = { all: false, names: [] };

export const InstanceView = z.object({
  id: InstanceId,
  kind: z.string(),
  label: z.string(),
  enabled: z.boolean(),
  /** False when the provider's CLI was not found or is too old. */
  available: z.boolean(),
  detail: z.string().optional(),
  /** The CLI's own config home for this account; null means the provider's default. */
  homeDir: z.string().nullable().default(null),
  authState: AuthState.default("unknown"),
  /** Who is signed in (an email or plan), shown masked until clicked. */
  identity: z.string().nullable().default(null),
  cliVersion: z.string().nullable().default(null),
  catalog: ModelCatalog.nullable().default(null),
  capabilities: InstanceCapabilities,
  sortOrder: z.number().int().default(0),
  limits: z.array(UsageLimit).default([]),
  /** The CLI this account runs; null is the one found on the PATH. */
  binaryPath: z.string().nullable().default(null),
  /**
   * Environment variables the CLI may see besides the system's essentials (a trailing `*` matches
   * a prefix); null passes the server's environment, cleaned (05 rule 5).
   */
  envAllowlist: z.array(z.string()).nullable().default(null),
  /** An ACP agent's arguments, passed as they are; null uses the agent registry's (05, ACP). */
  launchArgs: z.array(z.string()).nullable().default(null),
  /** Marks the account's threads so mixed accounts stand out (05). */
  accentColor: AccentColor.nullable().default(null),
  /** On the corner of the logo; null shows letters from the account's name (decision 251). */
  mark: AccountMark.nullable().default(null),
  /** The claude.ai connectors the account's last session reported, by name (decision 272). */
  connectors: z.array(Connector).max(100).default([]),
  connectorsOff: ConnectorsOff.default(NO_CONNECTORS_OFF),
});
export type InstanceView = z.infer<typeof InstanceView>;

export const HistoryPageParams = z.object({
  threadId: ThreadId,
  /** Return runs with an ordinal below this one. */
  beforeOrdinal: z.number().int().positive(),
  limit: z.number().int().min(1).max(100).default(20),
});
export type HistoryPageParams = z.infer<typeof HistoryPageParams>;

export const HistoryPage = z.object({
  runs: z.array(RunView),
  messages: z.array(MessageView),
  items: z.array(ItemView),
  asks: z.array(AskView),
  hasMore: z.boolean(),
});
export type HistoryPage = z.infer<typeof HistoryPage>;
