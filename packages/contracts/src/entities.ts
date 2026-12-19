import { z } from "zod/mini";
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
  model: z.nullable(z.string().check(z.minLength(1))),
  effort: z.nullable(z.string().check(z.minLength(1))),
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
  model: z.nullable(z.string().check(z.minLength(1))),
  effort: z.nullable(z.string().check(z.minLength(1))),
  runtimeMode: z.nullable(RuntimeMode),
  startIn: z.nullable(StartIn),
});
export type ProjectThreadDefaults = z.infer<typeof ProjectThreadDefaults>;

export const ProjectView = z.object({
  id: ProjectId,
  name: z.string(),
  /** Absolute path on the environment; shown as-is. */
  rootPath: z.string(),
  sortOrder: z.int(),
  /** The account new threads here use, over each client's own default (05). */
  defaultInstanceId: z._default(z.nullable(InstanceId), null),
  /** The module board its threads show; null is the default board (decision 182). */
  board: z._default(z.nullable(Board), null),
  /** Its own defaults for new threads; null uses the server's throughout. */
  threadDefaults: z._default(z.nullable(ProjectThreadDefaults), null),
  /**
   * The server's own "No project" project: each of its threads works in a folder of its own
   * under `rootPath`, made by the server. Clients cannot create or remove one.
   */
  scratch: z._default(z.boolean(), false),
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
/**
 * Colors a theme may also set (decision 368). One left out is mixed from the base tokens in the
 * stylesheet, so a theme of only the sixteen base tokens looks as it always did.
 */
export const THEME_EXTRA_TOKENS = [
  "sidebar",
  "topbar",
  "composer",
  "canvas",
  "selection",
  "code-bg",
  "syntax-comment",
  "syntax-keyword",
  "syntax-string",
  "syntax-number",
  "syntax-function",
  "syntax-type",
  "syntax-variable",
  "diff-add",
  "diff-del",
  "info",
  "term-black",
  "term-red",
  "term-green",
  "term-yellow",
  "term-blue",
  "term-magenta",
  "term-cyan",
  "term-white",
  "term-bright-black",
  "term-bright-red",
  "term-bright-green",
  "term-bright-yellow",
  "term-bright-blue",
  "term-bright-magenta",
  "term-bright-cyan",
  "term-bright-white",
] as const;
export type ThemeToken = (typeof THEME_TOKENS)[number] | (typeof THEME_EXTRA_TOKENS)[number];
const HexColor = z.string().check(z.regex(/^#[0-9a-fA-F]{6}$/));
/** One mode's colors: every base token, and any of the extra ones. */
export const ThemeTokens = z
  .partialRecord(z.enum([...THEME_TOKENS, ...THEME_EXTRA_TOKENS]), HexColor)
  .check(
    z.refine((tokens) => THEME_TOKENS.every((token) => token in tokens), {
      message: "A theme needs every base color.",
    }),
  );
export type ThemeTokens = z.infer<typeof ThemeTokens>;

/** A font stack: names, quotes, commas and spaces, nothing that could end the CSS value. */
const FontStack = z.string().check(z.maxLength(300), z.regex(/^[\w\s"',.-]+$/));
/**
 * What a theme sets beyond colors (decision 368): fonts, corners, spacing and the board's
 * canvas. Each left out keeps the app's own.
 */
export const ThemeStyle = z.object({
  fontUi: z.optional(FontStack),
  fontCode: z.optional(FontStack),
  /** Corner radius of cards in px; controls take 4 px less. */
  radius: z.optional(z.int().check(z.minimum(0), z.maximum(24))),
  density: z.optional(z.enum(["compact", "normal", "roomy"])),
  /** The board's canvas behind the tiles. */
  canvas: z.optional(z.enum(["plain", "dots", "grid"])),
});
export type ThemeStyle = z.infer<typeof ThemeStyle>;

/** A font family's name: letters, digits, spaces and hyphens, nothing that could end CSS. */
const FontFamily = z.string().check(z.regex(/^[A-Za-z0-9][\w -]{0,59}$/));
/**
 * A font a theme carries (decision 371): its file is kept in the data folder's `theme-fonts`,
 * named by the SHA-256 of its bytes, and served to the app from the same origin.
 */
export const ThemeFont = z.object({
  family: FontFamily,
  /** One weight (`400`) or a variable font's range (`100 900`). */
  weight: z.optional(z.string().check(z.regex(/^[1-9]00( [1-9]00)?$/))),
  style: z.optional(z.enum(["normal", "italic"])),
  file: z.string().check(z.regex(/^[0-9a-f]{64}\.(woff2|woff|ttf|otf)$/)),
});
export type ThemeFont = z.infer<typeof ThemeFont>;
/** At most this many fonts in one theme. */
export const THEME_FONTS_MAX = 12;

/**
 * An image a theme carries (decision 375): artwork for frames, crests, textures and icons, too
 * large for its CSS. Its file is kept in the data folder's `theme-images`, named by the SHA-256
 * of its bytes and served from the same origin; the theme's CSS reaches it as
 * `var(--image-<name>)`, a `url(...)` ready for `background` or `border-image`.
 */
export const ThemeImage = z.object({
  name: z.string().check(z.regex(/^[a-z][a-z0-9-]{0,39}$/)),
  file: z.string().check(z.regex(/^[0-9a-f]{64}\.(png|jpg|webp|gif|avif)$/)),
});
export type ThemeImage = z.infer<typeof ThemeImage>;
/** At most this many images in one theme. */
export const THEME_IMAGES_MAX = 64;

/**
 * A theme's shader (decision 373): a GLSL fragment shader in Shadertoy's form, a
 * `mainImage(out vec4 color, in vec2 coord)`, drawn live behind the app. It gets `iTime`,
 * `iResolution`, `iMouse` and the theme's colors as `cfBg`, `cfCard`, `cfText`, `cfAccent`.
 */
export const ThemeShader = z.object({
  code: z.string().check(z.minLength(1), z.maxLength(20_000)),
  /** How strongly it shows over the canvas color, 0 to 1. */
  opacity: z.optional(z.number().check(z.minimum(0), z.maximum(1))),
  /** How fast its clock runs; 0 holds it still. */
  speed: z.optional(z.number().check(z.minimum(0), z.maximum(4))),
  /** The share of the screen's pixels it draws, for speed: 0.25 to 1. */
  scale: z.optional(z.number().check(z.minimum(0.25), z.maximum(1))),
});
export type ThemeShader = z.infer<typeof ThemeShader>;

/** A number, or a range `[least, most]` each particle picks from. */
const ParticleRange = (least: number, most: number) => {
  const n = z.number().check(z.minimum(least), z.maximum(most));
  return z.union([n, z.tuple([n, n])]);
};

/**
 * One of a theme's particle emitters (decision 381): the app keeps `count` particles alive in
 * every element `target` (a CSS selector) matches, drawn over it and clipped to it. Each is
 * born at the side `from` names (or anywhere in it), travels toward `direction` in degrees
 * (0 right, 90 down) give or take `spread`, and fades in and out over its `life` in seconds.
 */
export const ThemeEmitter = z.object({
  target: z.string().check(z.minLength(1), z.maxLength(200)),
  count: z.int().check(z.minimum(1), z.maximum(150)),
  from: z.optional(z.enum(["area", "top", "bottom", "left", "right"])),
  direction: z.optional(z.number().check(z.minimum(0), z.maximum(360))),
  spread: z.optional(z.number().check(z.minimum(0), z.maximum(360))),
  /** Pixels a second. */
  speed: z.optional(ParticleRange(0, 800)),
  /** Diameter in pixels, or an image's width. */
  size: z.optional(ParticleRange(0.5, 400)),
  life: z.optional(ParticleRange(0.2, 60)),
  /** Each particle takes one; left out, the theme's accent. */
  colors: z.optional(
    z.array(z.string().check(z.regex(/^#[0-9a-f]{6}$/i))).check(z.minLength(1), z.maxLength(6)),
  ),
  opacity: z.optional(z.number().check(z.minimum(0), z.maximum(1))),
  /** A soft light around each, in pixels. */
  glow: z.optional(z.number().check(z.minimum(0), z.maximum(32))),
  /** How much each flickers, 0 to 1. */
  twinkle: z.optional(z.number().check(z.minimum(0), z.maximum(1))),
  /** How far each wavers across its path, in pixels. */
  sway: z.optional(z.number().check(z.minimum(0), z.maximum(80))),
  /** One of the theme's images drawn as each particle, in place of a dot; `size` is its width. */
  image: z.optional(z.string().check(z.regex(/^[a-z][a-z0-9-]{0,39}$/))),
  /**
   * Draw inside the element at this z-index, under the theme's own layers with a higher one
   * (its pseudo-elements, say), in place of over the whole page.
   */
  zIndex: z.optional(z.int().check(z.minimum(-1), z.maximum(10))),
  /** The part of the element they live in: `[left, top, width, height]` in pixels. */
  region: z.optional(
    z.tuple([
      z.number().check(z.minimum(0), z.maximum(4000)),
      z.number().check(z.minimum(0), z.maximum(4000)),
      z.number().check(z.minimum(1), z.maximum(4000)),
      z.number().check(z.minimum(1), z.maximum(4000)),
    ]),
  ),
  /** How far in from the edges of where they live they fade out, in pixels. */
  feather: z.optional(z.number().check(z.minimum(0), z.maximum(200))),
  /** `add` adds their light to what is under them, as glows and energy do. */
  blend: z.optional(z.enum(["normal", "add"])),
});
export type ThemeEmitter = z.infer<typeof ThemeEmitter>;
/** A theme's emitters, at most eight. */
export const ThemeParticles = z.array(ThemeEmitter).check(z.maxLength(8));

/** Theme ids the app has built in; an installed theme cannot take one (decision 368). */
export const BUILTIN_THEME_IDS = ["system", "light", "dark", "cyber"] as const;

/** An installed theme, shared by every client of the environment; each picks its own (10). */
export const ThemeView = z.object({
  id: z.string().check(z.regex(/^[a-z0-9][a-z0-9-]{0,63}$/)),
  name: z.string().check(z.minLength(1), z.maxLength(80)),
  /** One mode or both; a one-mode theme switches the app to that mode. */
  light: z.nullable(ThemeTokens),
  dark: z.nullable(ThemeTokens),
  style: z.optional(ThemeStyle),
  fonts: z.optional(z.array(ThemeFont).check(z.maxLength(THEME_FONTS_MAX))),
  shader: z.optional(ThemeShader),
  particles: z.optional(ThemeParticles),
  /** One of its images, a picture of the theme in use, shown where themes are listed. */
  preview: z.optional(z.string().check(z.regex(/^[a-z][a-z0-9-]{0,39}$/))),
  images: z.optional(
    z.array(ThemeImage).check(
      z.maxLength(THEME_IMAGES_MAX),
      z.refine((list) => new Set(list.map((i) => i.name)).size === list.length, {
        message: "two images have the same name",
      }),
    ),
  ),
  customCss: z.string().check(z.maxLength(100_000)),
  source: z.enum(["codeforge", "vscode"]),
});
export type ThemeView = z.infer<typeof ThemeView>;

export const ProjectActionIcon = z.enum(["play", "test", "lint", "configure", "build", "debug"]);
export type ProjectActionIcon = z.infer<typeof ProjectActionIcon>;

/** A saved shell command run with one click, for every project (global) or one (03, 07). */
export const ProjectActionView = z.object({
  id: ProjectActionId,
  /** Null for a global action. */
  projectId: z.nullable(ProjectId),
  label: z.string(),
  command: z.string(),
  icon: ProjectActionIcon,
  sortOrder: z.int(),
  runOnWorktreeCreate: z.boolean(),
  runOnSettle: z.boolean(),
  stopOnSettle: z.boolean(),
  background: z.boolean(),
  previewUrl: z.nullable(z.string()),
  openPreviewOnRun: z.boolean(),
});
export type ProjectActionView = z.infer<typeof ProjectActionView>;

/** Wall-clock time of day, 24-hour "HH:MM". */
export const TimeOfDay = z.string().check(z.regex(/^([01]\d|2[0-3]):[0-5]\d$/));

/** An IANA time zone the runtime knows, such as "Europe/Paris". */
export const TimeZone = z.string().check(
  z.minLength(1),
  z.maxLength(64),
  z.refine((zone) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, "unknown time zone"),
);

/** When a scheduled task runs (M8). Days are 0 (Sunday) to 6, in the schedule's time zone. */
export const ScheduleRecurrence = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("once"), at: EpochMs }),
  z.object({ kind: z.literal("interval"), everyMinutes: z.int().check(z.gte(5), z.lte(43_200)) }),
  z.object({
    kind: z.literal("daily"),
    time: TimeOfDay,
    days: z.array(z.int().check(z.gte(0), z.lte(6))).check(z.minLength(1), z.maxLength(7)),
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
  threadId: z.nullable(ThreadId),
  /** The account for new threads; null: the project's default, as for any new thread. */
  instanceId: z.nullable(InstanceId),
  enabled: z.boolean(),
  /** Null when disabled or when a one-time schedule has run. */
  nextRunAt: z.nullable(EpochMs),
  lastRunAt: z.nullable(EpochMs),
  /** The thread the last run went to. */
  lastThreadId: z.nullable(ThreadId),
  /** Why the last run could not start; null when it did. */
  lastError: z.nullable(ErrorCode),
  createdAt: EpochMs,
});
export type ScheduleView = z.infer<typeof ScheduleView>;

/** The model a thread uses; `model: null` is the provider's default ("default" is never sent). */
export const ModelSelection = z.object({
  model: z.nullable(z.string().check(z.minLength(1))),
  effort: z._default(z.nullable(z.string().check(z.minLength(1))), null),
  /** An agent's own session mode (ACP), passed on as offered; null keeps the agent's default. */
  agentMode: z._default(z.nullable(z.string().check(z.minLength(1))), null),
  /**
   * How fast the model answers: one of its `speeds`, or `STANDARD_SPEED`. Absent follows the
   * account's speed (decisions 331, 332).
   */
  speed: z.optional(z.nullable(z.string().check(z.minLength(1)))),
});
export type ModelSelection = z.infer<typeof ModelSelection>;

/** How full the provider's context window is, as last reported. */
export const ContextUsage = z.object({
  used: z.int().check(z.nonnegative()),
  limit: z.nullable(z.int().check(z.positive())),
});
export type ContextUsage = z.infer<typeof ContextUsage>;

/**
 * A thread bound to its own git worktree and branch, created next to the project (07). A thread
 * of the "No project" project has a plain folder here instead: no git, and an empty `branch`.
 */
export const ThreadWorktree = z.object({
  /** Absolute path; empty until the worktree exists. */
  path: z.string(),
  /** Empty for a plain folder. */
  branch: z.string(),
  state: z.enum(["creating", "ready", "failed"]),
  error: z.optional(z.string()),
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
  archivedAt: z.nullable(EpochMs),
  pinned: z.boolean(),
  /**
   * When the user put the thread away as done; null while it is in the main list. The user's next
   * message brings it back (decision 214). This is the thread's own state, not a run's.
   */
  settledAt: z._default(z.nullable(EpochMs), null),
  /** After a Stop or a recovery, queued runs wait until the user resumes the queue. */
  queuePaused: z.boolean(),
  worktree: z.nullable(ThreadWorktree),
  modelSelection: z._default(ModelSelection, { model: null, effort: null, agentMode: null }),
  context: z._default(z.nullable(ContextUsage), null),
  /**
   * The next turn starts a fresh provider conversation seeded with a summary of the thread, because
   * the account changed or the old conversation could not be resumed (05 rule 15).
   */
  handoffPending: z._default(z.boolean(), false),
  /** The page the thread's preview panel shows (M8, built-in preview); null for none. */
  previewUrl: z._default(z.nullable(z.string()), null),
  /** Where the title came from: the placeholder, generated from the conversation, or the user. */
  titleSource: z._default(z.enum(["default", "auto", "user"]), "default"),
  /** When something last needed the user's eyes: a run settled or an ask opened (03, unread). */
  attentionAt: z._default(z.nullable(EpochMs), null),
  /** When a client last showed the thread to the user; unread while before `attentionAt`. */
  lastReadAt: z._default(z.nullable(EpochMs), null),
  /** The thread whose agent started this one with `start_thread` (decision 381); null otherwise. */
  parentThreadId: z._default(z.nullable(ThreadId), null),
  lastActivityAt: EpochMs,
  createdAt: EpochMs,
  updatedAt: EpochMs,
});
export type ThreadView = z.infer<typeof ThreadView>;

export const RunFailure = z.object({
  code: ErrorCode,
  message: z.string(),
  resetAt: z.optional(EpochMs),
});
export type RunFailure = z.infer<typeof RunFailure>;

export const RunView = z.object({
  id: RunId,
  threadId: ThreadId,
  ordinal: z.int().check(z.positive()),
  author: RunAuthor,
  userMessageId: z.nullable(MessageId),
  status: RunStatus,
  attempt: z.int().check(z.nonnegative()),
  startedAt: z.nullable(EpochMs),
  endedAt: z.nullable(EpochMs),
  failure: z.nullable(RunFailure),
  /** Set once a Stop is accepted: the run then ends interrupted, whatever the provider reports. */
  stopRequestedAt: z.nullable(EpochMs),
  /** Times this run was continued after its process was lost (capped). */
  recoveries: z.int().check(z.nonnegative()),
  /** The workspace snapshot taken after the run's provider turn ended (07). */
  checkpointState: z.enum(["none", "pending", "captured", "failed"]),
  /** Set when a rollback removed this run from the conversation; the run stays, hidden. */
  rolledBackAt: z.nullable(EpochMs),
  /** A usage-limited run the user chose to retry once the limit resets (05 rule 17). */
  retryAt: z._default(z.nullable(EpochMs), null),
  /** The step the provider reported before its first output; read only while the run is running. */
  startup: z._default(z.nullable(RunStartup), null),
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
  runId: z.nullable(RunId),
  status: z.enum(["pending", "captured", "failed", "unavailable"]),
  skipped: z.array(SkippedFile),
  error: z.nullable(z.string()),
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
  size: z.int().check(z.nonnegative()),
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
  steer: z.nullable(z.enum(["pending", "delivered", "requeued"])),
  attachments: z._default(z.array(AttachmentRef), []),
  createdAt: EpochMs,
});
export type MessageView = z.infer<typeof MessageView>;

/** Payload shape depends on `kind` (14, item kinds); renderers fall back for unknown kinds. */
export const ItemPayload = z.record(z.string(), z.unknown());
export type ItemPayload = z.infer<typeof ItemPayload>;

/** The name of an image the server keeps for an item: its SHA-256 and its type. */
export const KeptImageName = z.string().check(z.regex(/^[0-9a-f]{64}\.(png|jpg|gif|webp)$/));

/**
 * An image an agent looked at, made or got from a tool, as its item's payload lists it under
 * `images` (decision 329): the server's own copy, and the file it was copied from, if it was one.
 */
export interface KeptImage {
  image: string;
  path?: string;
}

/** The images an item's payload lists; anything that is not one is left out. */
export function keptImages(payload: ItemPayload): KeptImage[] {
  if (!Array.isArray(payload.images)) return [];
  return payload.images.flatMap((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { image, path } = entry as Record<string, unknown>;
    if (!KeptImageName.safeParse(image).success) return [];
    return [{ image: image as string, ...(typeof path === "string" ? { path } : {}) }];
  });
}

export const ItemView = z.object({
  id: ItemId,
  threadId: ThreadId,
  runId: RunId,
  /** Stable and monotonic per thread. */
  sequence: z.int().check(z.positive()),
  kind: ItemKind,
  status: ItemStatus,
  startedAt: EpochMs,
  endedAt: z.nullable(EpochMs),
  payload: ItemPayload,
  /** The subagent item this one belongs to; null for the main agent's own work (05 rule 14). */
  parentItemId: z._default(z.nullable(ItemId), null),
});
export type ItemView = z.infer<typeof ItemView>;

/** An option as the provider offers it; `id` is passed back to the provider unchanged. */
export const AskOption = z.object({
  id: z.string().check(z.minLength(1)),
  label: z.string(),
  description: z.optional(z.string()),
  /** How the UI styles it; never changes what is sent. */
  tone: z._default(z.enum(["approve", "approve-always", "deny", "neutral"]), "neutral"),
});
export type AskOption = z.infer<typeof AskOption>;

export const AskQuestion = z.object({
  question: z.string(),
  header: z.optional(z.string()),
  multiSelect: z._default(z.boolean(), false),
  options: z.array(z.object({ label: z.string(), description: z.optional(z.string()) })),
  /** Whether a free-text answer is accepted besides the options. */
  allowOther: z._default(z.boolean(), true),
});
export type AskQuestion = z.infer<typeof AskQuestion>;

/** What the agent wants to do, shown exactly in the approval card. */
export const AskDetail = z.object({
  toolName: z.optional(z.string()),
  command: z.optional(z.string()),
  path: z.optional(z.string()),
  /** Text diff or file content preview, already bounded in size. */
  preview: z.optional(z.string()),
  /** The subagent that asks, by its name; absent when the main agent does (decision 334). */
  agent: z.optional(z.string()),
});
export type AskDetail = z.infer<typeof AskDetail>;

export const AskAnswer = z.union([
  z.object({ optionId: z.string().check(z.minLength(1)) }),
  /** One answer per question, keyed by the question text. */
  z.object({ answers: z.record(z.string(), z.string()) }),
  z.object({ decline: z.object({ feedback: z.optional(z.string().check(z.maxLength(4000))) }) }),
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
  answer: z.nullable(AskAnswer),
  createdAt: EpochMs,
  resolvedAt: z.nullable(EpochMs),
});
export type AskView = z.infer<typeof AskView>;

/** A speed above standard a model can run at, named and described by the provider. */
export const ModelSpeed = z.object({
  id: z.string().check(z.minLength(1)),
  label: z.string(),
  description: z._default(z.string(), ""),
});
export type ModelSpeed = z.infer<typeof ModelSpeed>;

/** A model as a provider offers it; `id` is passed to the provider unchanged. */
export const CatalogModel = z.object({
  id: z.string().check(z.minLength(1)),
  label: z.string(),
  isDefault: z._default(z.boolean(), false),
  /** Reasoning effort levels the model accepts; empty when it has none to choose. */
  efforts: z._default(z.array(z.string()), []),
  defaultEffort: z._default(z.nullable(z.string()), null),
  /** The speeds above standard it can run at (decision 331); absent when it has none. */
  speeds: z.optional(z.array(ModelSpeed)),
  /** The speed it runs at when none is chosen, by the CLI's own setting. */
  defaultSpeed: z.optional(z.string()),
});
export type CatalogModel = z.infer<typeof CatalogModel>;

/** A session mode an agent defines and enforces itself (ACP session modes). */
export const AgentMode = z.object({
  id: z.string().check(z.minLength(1)),
  label: z.string(),
  description: z._default(z.string(), ""),
});
export type AgentMode = z.infer<typeof AgentMode>;

export const ModelCatalog = z.object({
  models: z.array(CatalogModel),
  /** The agent's own modes; empty for accounts without them. */
  agentModes: z._default(z.array(AgentMode), []),
  /** The mode a new session starts in, as the agent reported it. */
  defaultAgentMode: z._default(z.nullable(z.string()), null),
  /**
   * `bundled`: the shipped manifest; `provider`: read from the installed CLI; `account`: the
   * account's own list (a gateway account, decision 292).
   */
  source: z.enum(["bundled", "provider", "account"]),
  updatedAt: EpochMs,
});
export type ModelCatalog = z.infer<typeof ModelCatalog>;

export const InstanceCapabilities = z.object({
  resume: z.boolean(),
  steer: z.boolean(),
  rollback: z.enum(["none", "conversation"]),
  runtimeModes: z.array(RuntimeMode),
  /** The model can change between turns without a new session. */
  liveModelChange: z._default(z.boolean(), false),
  /** Token usage and context window size are reported. */
  usage: z._default(z.boolean(), false),
  /** What a message may carry to this provider. */
  attachments: z._default(z.object({ images: z.boolean(), files: z.boolean() }), {
    images: false,
    files: false,
  }),
  /** A conversation rollback may reach back past a compaction (04, compaction). */
  rollbackPastCompaction: z._default(z.boolean(), false),
  /** It answers a one-shot question outside a thread, such as for a title (05 rule 20). */
  oneShot: z._default(z.boolean(), false),
});
export type InstanceCapabilities = z.infer<typeof InstanceCapabilities>;

export const AuthState = z.enum(["unknown", "ok", "needs-login"]);
export type AuthState = z.infer<typeof AuthState>;

/** A configured provider (an "account"), as the shell lists it. */
export const AccentColor = z.string().check(z.regex(/^#[0-9a-fA-F]{6}$/));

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

/**
 * Logos an account may show in place of its agent's (decision 295): where a gateway account's
 * models come from, while Claude Code still runs them.
 */
export const ACCOUNT_LOGOS = ["aws", "bedrock"] as const;
export const AccountLogo = z.enum(ACCOUNT_LOGOS);
export type AccountLogo = z.infer<typeof AccountLogo>;
/** The most models an account lists, its own or switched off (decisions 292, 295). */
export const MAX_ACCOUNT_MODELS = 500;

const graphemes = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].length;

/**
 * What sits on the corner of an account's logo (decision 251): one or two letters, one emoji, an
 * icon from the set, or an image the server keeps under the name of its own SHA-256.
 */
export const AccountMark = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("letters"), text: z.string().check(z.regex(/^[\p{L}\p{N}]{1,2}$/u)) }),
  z.object({
    kind: z.literal("emoji"),
    text: z.string().check(
      z.maxLength(32),
      z.refine(
        (text) =>
          graphemes(text) === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}/u.test(text),
        "One emoji.",
      ),
    ),
  }),
  z.object({ kind: z.literal("icon"), name: z.enum(ACCOUNT_ICONS) }),
  z.object({
    kind: z.literal("image"),
    file: z.string().check(z.regex(/^[0-9a-f]{64}\.(png|jpg|webp|gif)$/)),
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
  windowMinutes: z.nullable(z.int().check(z.positive())),
  /** Null when the provider says only whether the limit is reached. */
  usedPercent: z.nullable(z.number().check(z.gte(0), z.lte(100))),
  exceeded: z.boolean(),
  resetAt: z.nullable(EpochMs),
});
export type UsageLimit = z.infer<typeof UsageLimit>;

/** A claude.ai connector's state, as the CLI reports it (decision 272). */
export const ConnectorStatus = z.enum(["connected", "needs-auth", "pending", "failed", "disabled"]);
export type ConnectorStatus = z.infer<typeof ConnectorStatus>;
const ConnectorName = z.string().check(z.minLength(1), z.maxLength(200));
/** Only a connector's name and state are kept: no URL, tools or token. */
export const Connector = z.object({ name: ConnectorName, status: ConnectorStatus });
export type Connector = z.infer<typeof Connector>;
/** The connectors the user turned off for an account; every other one is on. */
export const ConnectorsOff = z.object({
  all: z.boolean(),
  names: z.array(ConnectorName).check(z.maxLength(100)),
});
export type ConnectorsOff = z.infer<typeof ConnectorsOff>;
export const NO_CONNECTORS_OFF: ConnectorsOff = { all: false, names: [] };

/**
 * Where a local MCP server comes from: Claude Code's or the Claude desktop app's settings
 * (decision 280), a Claude Code plugin that is on, or a project's `.mcp.json` (decision 311).
 */
export const LocalMcpSource = z.enum(["claude-code", "claude-desktop", "plugin", "project"]);
export type LocalMcpSource = z.infer<typeof LocalMcpSource>;
/**
 * An MCP server set up on the server's machine for Claude Code or the Claude desktop app. Only its
 * name, where it comes from, whether it runs here and its state: its command, URL and secrets stay
 * on the server.
 */
export const LocalMcpServer = z.object({
  name: ConnectorName,
  source: LocalMcpSource,
  transport: z.enum(["local", "remote"]),
  status: z.optional(ConnectorStatus),
  /** The one project whose threads can use it; without it, every thread of the account can. */
  projectId: z.optional(ProjectId),
  /**
   * For a server from a project's `.mcp.json`, which is repository content: a fingerprint of the
   * entry as the file has it. Its switch is kept with it, so a changed entry is off again until
   * an admin turns it on (decision 312).
   */
  approval: z.optional(z.string().check(z.minLength(1), z.maxLength(64))),
});
export type LocalMcpServer = z.infer<typeof LocalMcpServer>;
/**
 * What an account's switch for a local server is kept under: its name, within its project, and
 * for a project file's server the fingerprint of the entry that was turned on.
 */
export function localMcpKey(server: {
  name: string;
  projectId?: string | undefined;
  approval?: string | undefined;
}): string {
  const base = server.projectId ? `${server.projectId}:${server.name}` : server.name;
  return server.approval ? `${base}#${server.approval}` : base;
}
const LocalMcpKey = z.string().check(z.minLength(1), z.maxLength(300));

export const InstanceView = z.object({
  id: InstanceId,
  kind: z.string(),
  label: z.string(),
  enabled: z.boolean(),
  /** False when the provider's CLI was not found or is too old. */
  available: z.boolean(),
  detail: z.optional(z.string()),
  /** The CLI's own config home for this account; null means the provider's default. */
  homeDir: z._default(z.nullable(z.string()), null),
  authState: z._default(AuthState, "unknown"),
  /** Who is signed in (an email or plan), shown masked until clicked. */
  identity: z._default(z.nullable(z.string()), null),
  cliVersion: z._default(z.nullable(z.string()), null),
  catalog: z._default(z.nullable(ModelCatalog), null),
  capabilities: InstanceCapabilities,
  sortOrder: z._default(z.int(), 0),
  limits: z._default(z.array(UsageLimit), []),
  /** The CLI this account runs; null is the one found on the PATH. */
  binaryPath: z._default(z.nullable(z.string()), null),
  /**
   * Environment variables the CLI may see besides the system's essentials (a trailing `*` matches
   * a prefix); null passes the server's environment, cleaned (05 rule 5).
   */
  envAllowlist: z._default(z.nullable(z.array(z.string())), null),
  /** An ACP agent's arguments, passed as they are; null uses the agent registry's (05, ACP). */
  launchArgs: z._default(z.nullable(z.array(z.string())), null),
  /** Marks the account's threads so mixed accounts stand out (05). */
  accentColor: z._default(z.nullable(AccentColor), null),
  /** On the corner of the logo; null shows letters from the account's name (decision 251). */
  mark: z._default(z.nullable(AccountMark), null),
  /** The claude.ai connectors the account's last session reported, by name (decision 272). */
  connectors: z._default(z.array(Connector).check(z.maxLength(100)), []),
  connectorsOff: z._default(ConnectorsOff, NO_CONNECTORS_OFF),
  /** The MCP servers set up on this machine for Claude (decision 280); Claude accounts only. */
  localMcp: z._default(z.array(LocalMcpServer).check(z.maxLength(100)), []),
  /** The local servers turned on for this account; every other one is off. */
  localMcpOn: z._default(z.array(LocalMcpKey).check(z.maxLength(100)), []),
  /**
   * Model ids the account offers in place of its provider's list, in order, the first being its
   * default; empty keeps the provider's (a Claude account behind a gateway, decision 292).
   */
  customModels: z._default(z.array(z.string()).check(z.maxLength(MAX_ACCOUNT_MODELS)), []),
  /** Models switched off on the Providers page: left out of the model picker (decision 295). */
  hiddenModels: z._default(z.array(z.string()).check(z.maxLength(MAX_ACCOUNT_MODELS)), []),
  /** The speed its threads run at with none of their own; null follows the CLI's own setting. */
  speed: z.optional(z.nullable(z.string())),
  /** A logo shown in place of the agent's, such as AWS for a gateway account (decision 295). */
  logo: z._default(z.nullable(AccountLogo), null),
  /**
   * The gateway a Claude account's CLI talks to in place of Anthropic, as host and port from its
   * `ANTHROPIC_BASE_URL`; null for an account that signs in to its provider (decision 294).
   */
  gateway: z._default(z.nullable(z.string()), null),
});
export type InstanceView = z.infer<typeof InstanceView>;

export const HistoryPageParams = z.object({
  threadId: ThreadId,
  /** Return runs with an ordinal below this one. */
  beforeOrdinal: z.int().check(z.positive()),
  limit: z._default(z.int().check(z.gte(1), z.lte(100)), 20),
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
