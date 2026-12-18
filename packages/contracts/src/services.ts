import { z } from "zod/mini";
import { RuntimeMode, Scope } from "./domain.ts";
import { KeptImageName } from "./entities.ts";
import {
  CheckpointId,
  CustomModuleId,
  DeviceId,
  InstanceId,
  ProjectActionId,
  ProjectId,
  RunId,
  TerminalId,
  ThreadId,
} from "./ids.ts";

/**
 * Service calls (14): plain request/response over the WebSocket, no receipts. Each method has a
 * params schema; results are typed here so clients and server agree.
 */

const RelPath = z.string().check(z.maxLength(4096));

// Files

export const FilesListParams = z.object({ threadId: ThreadId, dir: z._default(RelPath, "") });
export const FileEntry = z.object({
  name: z.string(),
  /** Relative to the thread's folder, slash-separated. */
  path: z.string(),
  kind: z.enum(["file", "dir", "symlink"]),
  size: z.nullable(z.number()),
  /** Heavy or ignored folders are listed but not expanded by default. */
  ignored: z.boolean(),
});
export type FileEntry = z.infer<typeof FileEntry>;
export const FilesListResult = z.object({ entries: z.array(FileEntry), truncated: z.boolean() });
export type FilesListResult = z.infer<typeof FilesListResult>;

/** Folders on the server's machine, for picking a project's folder (`folders.browse`). */
export const FoldersBrowseParams = z.object({
  /** An absolute path; the user's home folder when left out. */
  path: z.optional(z.string().check(z.maxLength(4096))),
  showHidden: z._default(z.boolean(), false),
});
export const FolderBrowse = z.object({
  /** The folder listed, absolute. */
  path: z.string(),
  /** Its parent, or null at the top of a drive. */
  parent: z.nullable(z.string()),
  home: z.string(),
  /** Where folders start: "/" on macOS and Linux, each drive on Windows. */
  roots: z.array(z.string()),
  folders: z.array(z.object({ name: z.string(), path: z.string() })),
  /** The folder holds a Git repository. */
  git: z.boolean(),
  truncated: z.boolean(),
});
export type FolderBrowse = z.infer<typeof FolderBrowse>;

/** An image a reply names: a path in the thread's folder or a temporary one, or a `file:` URL. */
export const FilesImageParams = z.object({
  threadId: ThreadId,
  path: z.string().check(z.minLength(1), z.maxLength(4096)),
});
/** A short-lived address the image can be shown from. */
export const FilesImageResult = z.object({ url: z.string() });
export type FilesImageResult = z.infer<typeof FilesImageResult>;

/** A custom module's own key–value data (decision 319). */
export const ModuleDataGetParams = z.object({ moduleId: CustomModuleId });
export const ModuleData = z.object({ data: z.record(z.string(), z.string()) });
export type ModuleData = z.infer<typeof ModuleData>;
/** A null value deletes the key. */
export const ModuleDataSetParams = z.object({
  moduleId: CustomModuleId,
  key: z.string().check(z.minLength(1), z.maxLength(100)),
  value: z.nullable(z.string()),
});

/** A page an agent showed in a thread, named by the `page` of its item. */
export const PageUrlParams = z.object({
  page: z.string().check(z.regex(/^[0-9a-f]{64}$/)),
  /** The custom module showing it: a module that may use the network gets a page that can. */
  moduleId: z.optional(CustomModuleId),
});
/** A short-lived address for a sandboxed frame to load the page from. */
export const PageUrlResult = z.object({ url: z.string() });
export type PageUrlResult = z.infer<typeof PageUrlResult>;

export const FilesReadParams = z.object({
  threadId: ThreadId,
  path: RelPath.check(z.minLength(1)),
  maxBytes: z._default(z.int().check(z.positive(), z.lte(5_000_000)), 1_000_000),
});
/** The largest file a module writes, in bytes (decision 323). */
export const FILE_WRITE_LIMIT = 8 * 1024 * 1024;
/** A custom module writing a file in the thread's folder: text, or bytes in base64. */
export const FilesWriteParams = z.object({
  threadId: ThreadId,
  path: RelPath.check(z.minLength(1)),
  text: z.optional(z.string().check(z.maxLength(FILE_WRITE_LIMIT))),
  base64: z.optional(z.string().check(z.maxLength(Math.ceil(FILE_WRITE_LIMIT / 3) * 4))),
});
export const FilesWriteResult = z.object({ path: z.string(), size: z.number() });
export type FilesWriteResult = z.infer<typeof FilesWriteResult>;

export const FilesReadResult = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    path: z.string(),
    text: z.string(),
    size: z.number(),
    truncated: z.boolean(),
  }),
  z.object({ kind: z.literal("binary"), path: z.string(), size: z.number() }),
]);
export type FilesReadResult = z.infer<typeof FilesReadResult>;

export const FilesSearchParams = z.object({
  threadId: ThreadId,
  query: z.string().check(z.minLength(1), z.maxLength(500)),
  mode: z._default(z.enum(["name", "content"]), "name"),
  limit: z._default(z.int().check(z.gte(1), z.lte(500)), 100),
});
export const SearchMatch = z.object({
  path: z.string(),
  line: z.optional(z.int().check(z.positive())),
  column: z.optional(z.int().check(z.positive())),
  text: z.optional(z.string()),
});
export type SearchMatch = z.infer<typeof SearchMatch>;
export const FilesSearchResult = z.object({
  matches: z.array(SearchMatch),
  truncated: z.boolean(),
});
export type FilesSearchResult = z.infer<typeof FilesSearchResult>;

// MCP calls across a thread's project, for the MCP module's breakdown (decision 276)

/**
 * The project's tool calls that name an MCP server, by tool name as the provider gave it. `codex`
 * says the thread runs on a Codex account, whose calls read `server: tool`.
 */
/** Calls in each of the last 24 hours, oldest first, for a row's activity line (decision 327). */
export const MCP_HOURS = 24;

export const McpUsage = z.object({
  calls: z.array(
    z.object({
      name: z.string(),
      codex: z.boolean(),
      count: z.int().check(z.nonnegative()),
      failed: z.int().check(z.nonnegative()),
      /** When the latest call started, epoch ms. */
      last: z.number(),
      /** Calls started in each of the last `MCP_HOURS` hours, oldest first. */
      hours: z.array(z.int().check(z.nonnegative())).check(z.length(MCP_HOURS)),
    }),
  ),
});
export type McpUsage = z.infer<typeof McpUsage>;

/** The MCP servers a module lists, by name, whose logos it asks for (decision 327). */
export const McpIconsParams = z.object({
  threadId: ThreadId,
  names: z.array(z.string().check(z.minLength(1), z.maxLength(200))).check(z.maxLength(100)),
});
/** Logos as data URLs, by server name; a server with none is left out. */
export const McpIcons = z.object({ icons: z.record(z.string(), z.string()) });
export type McpIcons = z.infer<typeof McpIcons>;

// To-do list: the TODO.md at the top of the thread's folder (decision 240)

export const TodoItem = z.object({
  /** The item's first line in the file, from 0. */
  line: z.int().check(z.nonnegative()),
  /** That line as written; an edit sends it back so a file that changed since is noticed. */
  raw: z.string(),
  /** The item's markdown, its continuation lines joined. */
  text: z.string(),
  /** Ticked or not; null for a bullet with no box. */
  done: z.nullable(z.boolean()),
  /** 0 for a bullet at the top, 1 for one nested under it, and so on. */
  depth: z.int().check(z.nonnegative()),
});
export type TodoItem = z.infer<typeof TodoItem>;
export const TodoSection = z.object({
  /** The heading's text and line; null for the items before the first heading. */
  title: z.nullable(z.string()),
  line: z.nullable(z.int().check(z.nonnegative())),
  items: z.array(TodoItem),
});
export type TodoSection = z.infer<typeof TodoSection>;
export const TodoList = z.object({
  /** The file's path in the folder; null when there is none yet. */
  file: z.nullable(z.string()),
  /**
   * The checklists found (decision 366): the Markdown files at the top of the folder or under
   * `docs/` with at least one box, the file shown among them.
   */
  files: z.array(z.string()),
  sections: z.array(TodoSection),
});
export type TodoList = z.infer<typeof TodoList>;
/** A Markdown file in the folder, by its path there; null for the folder's `TODO.md`. */
const TodoFile = z._default(z.nullable(z.string().check(z.minLength(1), z.maxLength(1000))), null);
export const TodoReadParams = z.object({ threadId: ThreadId, file: TodoFile });
/** Every Markdown file in the folder, for opening one that has no boxes yet (decision 366). */
export const TodoFiles = z.object({ files: z.array(z.string()), truncated: z.boolean() });
export type TodoFiles = z.infer<typeof TodoFiles>;
export const TodoAddParams = z.object({
  threadId: ThreadId,
  file: TodoFile,
  text: z.string().check(z.trim(), z.minLength(1), z.maxLength(500)),
  /** The heading to add under, by its line; the first section when absent. */
  section: z._default(z.nullable(z.int().check(z.nonnegative())), null),
});
export const TodoSetDoneParams = z.object({
  threadId: ThreadId,
  file: TodoFile,
  line: z.int().check(z.nonnegative()),
  raw: z.string().check(z.maxLength(10_000)),
  done: z.boolean(),
});

// Skills

/** A skill of this machine's a message can start with, as `command` (decision 361). */
export interface SkillEntry {
  name: string;
  /** What to type for it: `/skills:pdf`. */
  command: string;
  description: string;
}
export interface SkillsListResult {
  skills: SkillEntry[];
}

// Git

export const ThreadParams = z.object({ threadId: ThreadId });

export const GitStatus = z.object({
  repo: z.boolean(),
  branch: z.nullable(z.string()),
  upstream: z.nullable(z.string()),
  ahead: z.int(),
  behind: z.int(),
  staged: z.int(),
  unstaged: z.int(),
  untracked: z.int(),
  detached: z.boolean(),
  /** A merge or rebase is in progress. */
  busy: z.nullable(z.enum(["merge", "rebase"])),
  remote: z.nullable(z.string()),
});
export type GitStatus = z.infer<typeof GitStatus>;

export const DiffTarget = z.discriminatedUnion("kind", [
  /** What one run changed: its checkpoint against the one before it. */
  z.object({ kind: z.literal("run"), runId: RunId }),
  /** Everything the thread's runs changed: baseline to the latest checkpoint. */
  z.object({ kind: z.literal("thread") }),
  /** Edits made since the latest checkpoint. */
  z.object({ kind: z.literal("working") }),
  /** What git has not committed yet: the last commit against the files on disk. */
  z.object({ kind: z.literal("uncommitted") }),
]);
export type DiffTarget = z.infer<typeof DiffTarget>;

export const GitDiffParams = z.object({ threadId: ThreadId, target: DiffTarget });
export const DiffFile = z.object({
  path: z.string(),
  change: z.enum(["added", "modified", "deleted", "type-changed"]),
  additions: z.int(),
  deletions: z.int(),
  binary: z.boolean(),
});
export type DiffFile = z.infer<typeof DiffFile>;
export const GitDiffResult = z.object({
  /** `pending` while a checkpoint is still being saved; `unavailable` without checkpoints. */
  state: z.enum(["ready", "pending", "unavailable"]),
  files: z.array(DiffFile),
});
export type GitDiffResult = z.infer<typeof GitDiffResult>;

export const GitDiffFileParams = z.extend(GitDiffParams, { path: RelPath.check(z.minLength(1)) });
export const FilePatch = z.object({
  path: z.string(),
  binary: z.boolean(),
  patch: z.nullable(z.string()),
  tooLarge: z.boolean(),
  oldSize: z.nullable(z.number()),
  newSize: z.nullable(z.number()),
});
export type FilePatch = z.infer<typeof FilePatch>;

export const CheckpointPreviewParams = z.union([
  z.object({ threadId: ThreadId, targetRunId: RunId, position: z.enum(["before", "after"]) }),
  z.object({ threadId: ThreadId, checkpointId: CheckpointId }),
]);
/** What a rollback or restore would do, for the confirmation dialog (S33). */
export const CheckpointPreview = z.object({
  checkpointId: z.nullable(CheckpointId),
  /** Runs that would leave the conversation. */
  runsHidden: z.int(),
  written: z.array(z.string()),
  deleted: z.array(z.string()),
  /** Edits made after the latest checkpoint, which the restore would discard. */
  dirty: z.array(z.string()),
  /** Why it cannot happen, if it cannot. */
  blocked: z.nullable(z.object({ code: z.string(), message: z.string() })),
});
export type CheckpointPreview = z.infer<typeof CheckpointPreview>;

export const GitCommitParams = z.object({
  threadId: ThreadId,
  /** Generated from the changes when absent. */
  message: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(10_000))),
});
export const GitCommitResult = z.object({
  commit: z.string(),
  message: z.string(),
  /** Repository hooks did not run because the user has not approved them (S39). */
  hooksSkipped: z.boolean(),
});
export type GitCommitResult = z.infer<typeof GitCommitResult>;

/** A branch the Changes module's branch menu lists. */
export const GitBranch = z.object({
  /** `feature/x` for a local branch, `origin/feature/x` for a remote one. */
  name: z.string(),
  remote: z.boolean(),
  /** The tip's commit time, in ms. */
  committedAt: z.number(),
  subject: z.string(),
  /** Checked out in another worktree, so it can't be checked out here. */
  elsewhere: z.boolean(),
  /** A local branch's upstream, and how far it is ahead of and behind it; null without one. */
  upstream: z.nullable(z.string()),
  ahead: z.nullable(z.int()),
  behind: z.nullable(z.int()),
  /** A local branch whose commits are all in the default branch. */
  merged: z.boolean(),
});
export type GitBranch = z.infer<typeof GitBranch>;
export const GitBranches = z.object({
  current: z.nullable(z.string()),
  /** What origin's HEAD names, else `main` or `master` where one exists. */
  defaultBranch: z.nullable(z.string()),
  /** Up to three local branches last checked out here, newest first, without the current one. */
  recent: z.array(z.string()),
  /** Local branches, then remote ones without a local branch of the same name; newest first. */
  branches: z.array(GitBranch),
  /** The thread works in a worktree of its own branch, so it doesn't switch. */
  worktree: z.boolean(),
});
export type GitBranches = z.infer<typeof GitBranches>;
export const GitSwitchBranchParams = z.object({
  threadId: ThreadId,
  branch: z.string().check(z.minLength(1), z.maxLength(500)),
});

export const GitCreateBranchParams = z.object({
  threadId: ThreadId,
  name: z.string().check(z.trim(), z.minLength(1), z.maxLength(250)),
});

export const GitPushResult = z.object({ remote: z.string(), branch: z.string() });
export type GitPushResult = z.infer<typeof GitPushResult>;

export const GitPullRequestParams = z.object({
  threadId: ThreadId,
  title: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(256))),
  body: z.optional(z.string().check(z.maxLength(60_000))),
  baseBranch: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(200))),
  draft: z._default(z.boolean(), false),
});
export const PullRequest = z.object({
  url: z.string(),
  number: z.int(),
  state: z.string(),
  checks: z.object({ passed: z.number(), failed: z.number(), pending: z.number() }),
});
export type PullRequest = z.infer<typeof PullRequest>;
/** Git hosts CodeForge opens pull (merge) requests on, each through its own CLI (07). */
export const GitHostKind = z.enum(["github", "gitlab"]);
export type GitHostKind = z.infer<typeof GitHostKind>;
export const PullRequestStatus = z.object({
  /**
   * `cli_missing` or `auth_required`: the UI shows that host's install or sign-in hint.
   * `unsupported`: the remote is on a host CodeForge has no CLI for.
   */
  host: z.enum(["ok", "cli_missing", "auth_required", "no_remote", "unsupported"]),
  /** Which host the remote is on; null when there is no remote or it is not supported. */
  kind: z._default(z.nullable(GitHostKind), null),
  pr: z.nullable(PullRequest),
});
export type PullRequestStatus = z.infer<typeof PullRequestStatus>;

export const HookFile = z.object({ name: z.string(), content: z.string() });
export const GitHooks = z.object({
  hooks: z.array(HookFile),
  /** Digest of the exact contents; approval is stored against it. */
  digest: z.string(),
  approved: z.boolean(),
  /** Hooks will be skipped on commit and push from this thread unless approved. */
  willSkip: z.boolean(),
});
export type GitHooks = z.infer<typeof GitHooks>;
export const GitApproveHooksParams = z.object({
  threadId: ThreadId,
  digest: z.string().check(z.minLength(1)),
});

// Terminals

export const TerminalOpenParams = z.object({
  threadId: ThreadId,
  cols: z._default(z.int().check(z.gte(2), z.lte(1000)), 80),
  rows: z._default(z.int().check(z.gte(2), z.lte(500)), 24),
  title: z.optional(z.string().check(z.maxLength(100))),
});
/**
 * Runs one line of shell, as a reply's Run button does, in a new terminal of the thread that ends
 * when the command does; its output then goes to the thread's agent as the user's message
 * (decision 308).
 */
export const TerminalRunParams = z.object({
  threadId: ThreadId,
  command: z.string().check(z.trim(), z.minLength(1), z.maxLength(300), z.regex(/^[^\r\n]*$/)),
  cols: z._default(z.int().check(z.gte(2), z.lte(1000)), 80),
  rows: z._default(z.int().check(z.gte(2), z.lte(500)), 24),
});
/** A command a custom module runs in the thread's folder and waits for (decision 323). */
export const TerminalExecParams = z.object({
  threadId: ThreadId,
  command: z.string().check(z.trim(), z.minLength(1), z.maxLength(16_000)),
  timeoutMs: z._default(z.int().check(z.gte(100), z.lte(120_000)), 30_000),
});
export const TerminalExecResult = z.object({
  /** Null when the command was stopped by a signal (the timeout included). */
  exitCode: z.nullable(z.int()),
  stdout: z.string(),
  stderr: z.string(),
  timedOut: z.boolean(),
  /** Output past 1 MB a stream was dropped. */
  truncated: z.boolean(),
});
export type TerminalExecResult = z.infer<typeof TerminalExecResult>;

export const TerminalView = z.object({
  id: TerminalId,
  /** Null for an account's setup terminal, which belongs to no thread. */
  threadId: z.nullable(ThreadId),
  title: z.string(),
  running: z.boolean(),
  exitCode: z.nullable(z.int()),
});
export type TerminalView = z.infer<typeof TerminalView>;
export const TerminalInputParams = z.object({
  terminalId: TerminalId,
  data: z.string().check(z.maxLength(64 * 1024)),
});
export const TerminalResizeParams = z.object({
  terminalId: TerminalId,
  cols: z.int().check(z.gte(2), z.lte(1000)),
  rows: z.int().check(z.gte(2), z.lte(500)),
});
export const TerminalIdParams = z.object({ terminalId: TerminalId });
export const TerminalRenameParams = z.object({
  terminalId: TerminalId,
  title: z.string().check(z.trim(), z.minLength(1), z.maxLength(100)),
});
export const TerminalList = z.object({ terminals: z.array(TerminalView) });
export type TerminalList = z.infer<typeof TerminalList>;

// Accounts

export const InstanceParams = z.object({ instanceId: InstanceId });
export const InstanceSetupParams = z.object({
  instanceId: InstanceId,
  cols: z._default(z.int().check(z.gte(2), z.lte(1000)), 100),
  rows: z._default(z.int().check(z.gte(2), z.lte(500)), 24),
});
export const InstanceSetup = z.object({
  /** Null when no terminal could open: show `command` to run by hand instead. */
  terminal: z.nullable(z.lazy(() => TerminalView)),
  command: z.string(),
  env: z.record(z.string(), z.string()),
});
export type InstanceSetup = z.infer<typeof InstanceSetup>;
export const ProposeHomeParams = z.object({
  kind: z.string().check(z.minLength(1)),
  label: z.string().check(z.minLength(1)),
});

/**
 * A variable set on an account for its CLI (decision 292). A secret's value never leaves the
 * server: it reads as null, and a null value sent back keeps the stored one.
 */
export const AccountEnvEntry = z.object({
  name: z.string().check(z.trim(), z.regex(/^[A-Za-z_][A-Za-z0-9_]*$/), z.maxLength(200)),
  value: z.nullable(z.string().check(z.maxLength(8192))),
  secret: z.boolean(),
});
export type AccountEnvEntry = z.infer<typeof AccountEnvEntry>;
export const AccountEnvironment = z.object({ entries: z.array(AccountEnvEntry) });
export type AccountEnvironment = z.infer<typeof AccountEnvironment>;
export const InstanceSetEnvironmentParams = z.object({
  instanceId: InstanceId,
  entries: z.array(AccountEnvEntry).check(z.maxLength(100)),
});

// Devices and pairing (08)

export const DeviceView = z.object({
  id: DeviceId,
  label: z.string(),
  /** `local`: the desktop app or a browser on this computer; `paired`: another device. */
  kind: z.enum(["local", "paired"]),
  scopes: z.array(Scope),
  /** The highest thread mode this device may act on (send, steer, answer asks). */
  modeCeiling: RuntimeMode,
  createdAt: z.number(),
  lastSeenAt: z.nullable(z.number()),
  /** The device making this call. */
  current: z.boolean(),
});
export type DeviceView = z.infer<typeof DeviceView>;

export const PairingView = z.object({
  id: z.string(),
  label: z.nullable(z.string()),
  scopes: z.array(Scope),
  modeCeiling: RuntimeMode,
  expiresAt: z.number(),
});
export type PairingView = z.infer<typeof PairingView>;

export const DeviceList = z.object({
  devices: z.array(DeviceView),
  pairings: z.array(PairingView),
});
export type DeviceList = z.infer<typeof DeviceList>;

export const CreatePairingParams = z.object({
  label: z.optional(z.string().check(z.trim(), z.maxLength(80))),
  scopes: z._default(z.array(Scope).check(z.minLength(1)), ["read", "run"]),
  modeCeiling: z._default(RuntimeMode, "supervised"),
  ttlSeconds: z._default(z.int().check(z.gte(30), z.lte(600)), 300),
});
/** The code is shown once, here; the server keeps only its hash. */
export const PairingOffer = z.extend(PairingView, {
  code: z.string(),
  /** Pairing links for each address this server answers on; the code travels in the fragment. */
  urls: z.array(z.string()),
  /** Remote access is off: only this computer can reach these links. */
  loopbackOnly: z.boolean(),
});
export type PairingOffer = z.infer<typeof PairingOffer>;

export const PairingIdParams = z.object({ pairingId: z.string().check(z.minLength(1)) });
export const DeviceIdParams = z.object({ deviceId: DeviceId });
export const SetScopesParams = z.object({
  deviceId: DeviceId,
  scopes: z.array(Scope).check(z.minLength(1)),
  modeCeiling: RuntimeMode,
});

/** What this connection may do, for the UI to hide controls (the server checks every call). */
export const WhoAmI = z.object({
  deviceId: DeviceId,
  label: z.string(),
  kind: z.enum(["local", "paired"]),
  scopes: z.array(Scope),
  modeCeiling: RuntimeMode,
});
export type WhoAmI = z.infer<typeof WhoAmI>;

export const NetworkInfo = z.object({
  /** The server listens beyond loopback (remote access on). */
  lan: z.boolean(),
  /** Base URLs other devices can use. */
  addresses: z.array(z.string()),
  tls: z.boolean(),
});
export type NetworkInfo = z.infer<typeof NetworkInfo>;

/** Ways other devices can reach this server through a tunnel (M8, `server.remoteAccess`). */
export const RemoteAccess = z.object({
  port: z.int(),
  /** Listens on loopback only; a tunnel or Tailscale Serve reaches it from elsewhere. */
  loopback: z.boolean(),
  tls: z.boolean(),
  tailscale: z.object({
    state: z.enum(["missing", "stopped", "running"]),
    /** This computer's MagicDNS name on the tailnet. */
    dnsName: z.nullable(z.string()),
    ips: z.array(z.string()),
    /** The tailnet HTTPS address Tailscale Serve forwards to this server, when it does. */
    serveUrl: z.nullable(z.string()),
  }),
  /** For an SSH tunnel from another computer: who and where to connect to. */
  ssh: z.object({ user: z.string(), host: z.string(), listening: z.boolean() }),
  /** This computer's IPv4 addresses on its networks, for tunnels such as Twingate. */
  lanAddresses: z.array(z.string()),
});
export type RemoteAccess = z.infer<typeof RemoteAccess>;

/** Pairing redemption over HTTP (`POST /api/pair`). */
export const RedeemPairing = z.object({
  code: z.string().check(z.trim(), z.minLength(4), z.maxLength(40)),
  label: z.string().check(z.trim(), z.minLength(1), z.maxLength(80)),
});
export const RedeemedPairing = z.object({ token: z.string(), deviceId: DeviceId });

export const AttachmentUrlsParams = z.object({
  ids: z.array(z.string().check(z.minLength(1))).check(z.minLength(1), z.maxLength(50)),
});
/** Short-lived signed URLs for `<img>`, which cannot send a token (08). */
export const AttachmentUrls = z.object({ urls: z.record(z.string(), z.string()) });
export type AttachmentUrls = z.infer<typeof AttachmentUrls>;

/** Short-lived signed URLs for the images the server keeps for items (decision 329). */
export const ImageUrlsParams = z.object({
  images: z.array(KeptImageName).check(z.minLength(1), z.maxLength(100)),
});
export const ImageUrls = z.object({ urls: z.record(z.string(), z.string()) });
export type ImageUrls = z.infer<typeof ImageUrls>;

/** Server-wide settings: every key, with defaults filled in (14, settings keys). */
export const SettingsSetParams = z.object({
  values: z.record(z.string(), z.unknown()),
});

/** Runs a project action in a terminal of the thread, in its worktree or project root (07). */
export const ProjectActionRunParams = z.object({ threadId: ThreadId, actionId: ProjectActionId });
export const ProjectActionRunResult = z.object({ terminalId: TerminalId });
export type ProjectActionRunResult = z.infer<typeof ProjectActionRunResult>;
/** Which actions have a live terminal in the thread, by action id. */
export const ProjectActionStatus = z.object({
  running: z.record(z.string(), TerminalId),
});
export type ProjectActionStatus = z.infer<typeof ProjectActionStatus>;
/** Commands from the repository's `codeforge.json`: read-only rows until imported (03). */
export const FileCommand = z.object({
  name: z.string(),
  command: z.string(),
  icon: z.nullable(z.string()),
});
export type FileCommand = z.infer<typeof FileCommand>;
export const FileCommands = z.object({
  commands: z.array(FileCommand),
  /** Why the file could not be read, when it exists but is not valid. */
  problem: z.nullable(z.string()),
});
export type FileCommands = z.infer<typeof FileCommands>;
export const ProjectParams = z.object({ projectId: ProjectId });
export const ProjectActionImportParams = z.object({
  projectId: ProjectId,
  name: z.string().check(z.minLength(1)),
});

/** Opens a file of the thread's folder in the editor on the server's machine (10). */
/** Also `files.openLink`, whose path may lie outside the thread's folder (decision 359). */
export const OpenInEditorParams = z.object({
  threadId: ThreadId,
  path: RelPath.check(z.minLength(1)),
  line: z.optional(z.int().check(z.positive())),
});

/** Names a thread again from what was said in it (decision 349). */
export const RegenerateTitleParams = z.object({ threadId: ThreadId });

export const SuggestCommitMessageParams = z.object({ threadId: ThreadId });
export const SuggestedCommitMessage = z.object({
  message: z.string(),
  /** False when the provider could not be asked and the message lists the files instead. */
  generated: z.boolean(),
});
export type SuggestedCommitMessage = z.infer<typeof SuggestedCommitMessage>;

/**
 * What the accounts used over a period, for the Usage window (decisions 227, 230): read from the
 * CLIs' own session histories, and from CodeForge's own runs for accounts that keep none.
 */
export const UsageSummaryParams = z.object({
  /** 1 covers the past 24 hours by the hour; a longer period, whole days of the user's calendar. */
  days: z.union([z.literal(1), z.literal(7), z.literal(30), z.literal(90)]),
  /** The client's `Date.getTimezoneOffset()`, so a day is the user's own day. */
  tzOffsetMinutes: z._default(z.int().check(z.gte(-900), z.lte(900)), 0),
});
const UsageBucket = z.object({
  /** When the hour or day begins. */
  at: z.number(),
  /** The kind of account: "claude", "codex", an ACP agent's kind; empty for a removed account. */
  provider: z.string(),
  /** The account that made the requests (decision 267); empty when it is not known. */
  account: z._default(z.string(), ""),
  /** Null when no model is known. */
  model: z.nullable(z.string()),
  /** Input neither read from nor written to the provider's cache. */
  inputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  outputTokens: z.number(),
  /** An estimate at the models' published API rates, or the cost an agent reported. */
  costUsd: z.number(),
  /** The cost by kind of token; together less than `costUsd` when a cost came as a total only. */
  inputCostUsd: z.number(),
  cacheReadCostUsd: z.number(),
  cacheWriteCostUsd: z.number(),
  outputCostUsd: z.number(),
  /** What reading from the cache saved against sending that input again. */
  savingsUsd: z.number(),
  /** Tokens of requests no price is known for. */
  unpricedTokens: z.number(),
});
export const UsageSummary = z.object({
  since: z.number(),
  bucketMs: z.number(),
  buckets: z.array(UsageBucket),
  /** Sessions (or threads) with a request in the period, per provider. */
  providers: z.array(z.object({ provider: z.string(), sessions: z.number() })),
  /** Sessions with a request in the period, per account and provider (decisions 267, 268). */
  accounts: z._default(
    z.array(
      z.object({ account: z.string(), provider: z._default(z.string(), ""), sessions: z.number() }),
    ),
    [],
  ),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

/**
 * How other apps install CodeForge themes (decision 369): the themes folder, the command that
 * starts the themes MCP server, and whether Claude Desktop has that server set up.
 */
export const ThemesConnection = z.object({
  folder: z.string(),
  mcp: z.object({
    command: z.string(),
    args: z.array(z.string()),
    env: z.record(z.string(), z.string()),
  }),
  claudeDesktop: z.enum(["connected", "outdated", "not-connected", "not-installed"]),
});
export type ThemesConnection = z.infer<typeof ThemesConnection>;

/** Methods and their scopes (08). */
export const serviceScopes = {
  "history.page": "read",
  "usage.summary": "read",
  "files.list": "read",
  "files.read": "read",
  // A custom module's writes (decision 323), like the other writes a client asks for.
  "files.write": "files-write",
  "files.image": "read",
  "page.url": "read",
  "artifact.list": "read",
  "artifact.read": "read",
  "module.data.get": "read",
  // Like the board: what a module keeps, not what runs.
  "module.data.set": "run",
  "files.search": "read",
  "skills.list": "read",
  "todo.read": "read",
  "todo.files": "read",
  "mcp.usage": "read",
  "mcp.icons": "read",
  "todo.add": "files-write",
  "todo.setDone": "files-write",
  "git.status": "read",
  "git.diff": "read",
  "git.diffFile": "read",
  "checkpoint.preview": "read",
  "git.branches": "read",
  "git.commit": "run",
  "git.switchBranch": "run",
  "git.createBranch": "run",
  "git.fetch": "run",
  "git.push": "run",
  "git.createPullRequest": "run",
  "git.pullRequestStatus": "read",
  "git.hooks": "read",
  "git.approveHooks": "admin",
  "terminal.open": "terminal",
  "terminal.run": "terminal",
  "terminal.exec": "terminal",
  "terminal.input": "terminal",
  "terminal.resize": "terminal",
  "terminal.rename": "terminal",
  "terminal.kill": "terminal",
  "terminal.list": "read",
  "instance.startSetup": "admin",
  "instance.checkAuth": "admin",
  "instance.refreshCatalog": "admin",
  "instance.proposeHome": "admin",
  "instance.environment": "admin",
  "instance.setEnvironment": "admin",
  "auth.whoami": "read",
  "device.list": "admin",
  "device.createPairing": "admin",
  "device.cancelPairing": "admin",
  "device.setScopes": "admin",
  "device.revoke": "admin",
  "server.network": "admin",
  "server.remoteAccess": "admin",
  "folders.browse": "admin",
  "attachment.urls": "read",
  "image.urls": "read",
  "settings.get": "read",
  "settings.set": "admin",
  "thread.regenerateTitle": "run",
  "git.suggestCommitMessage": "run",
  "files.openInEditor": "files-write",
  "files.openLink": "files-write",
  "projectAction.run": "terminal",
  "projectAction.stop": "terminal",
  "projectAction.status": "read",
  "projectAction.fileCommands": "read",
  "projectAction.import": "admin",
  "themes.connection": "admin",
  "themes.connectClaudeDesktop": "admin",
} as const;
export type ServiceMethod = keyof typeof serviceScopes;
