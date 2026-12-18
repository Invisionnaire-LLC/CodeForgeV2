import { z } from "zod/mini";
import { Board } from "./board.ts";
import type { Scope } from "./domain.ts";
import { RuntimeMode } from "./domain.ts";
import {
  AccentColor,
  AccountLogo,
  AccountMark,
  AskAnswer,
  MAX_ACCOUNT_MODELS,
  ModelSelection,
  ProjectActionIcon,
  ProjectThreadDefaults,
  ScheduleRecurrence,
  ThemeView,
  TimeZone,
} from "./entities.ts";
import {
  AskId,
  AttachmentId,
  CheckpointId,
  CustomModuleId,
  InstanceId,
  ItemId,
  ProjectActionId,
  ProjectId,
  RunId,
  ScheduleId,
  ThreadId,
} from "./ids.ts";
import { MODULE_NAME_LIMIT, ModulePower } from "./modules.ts";

function command<const T extends string, P extends z.ZodMiniType>(type: T, payload: P) {
  return z.object({ type: z.literal(type), payload });
}

const Title = z.string().check(z.trim(), z.minLength(1), z.maxLength(200));

export const ProjectCreate = command(
  "project.create",
  z.object({
    rootPath: z.string().check(z.minLength(1), z.maxLength(4096)),
    name: z.optional(Title),
  }),
);
export const ProjectRemove = command("project.remove", z.object({ projectId: ProjectId }));
/** The name is CodeForge's own: the project's folder keeps its name (decision 349). */
export const ProjectRename = command(
  "project.rename",
  z.object({ projectId: ProjectId, name: Title }),
);
/** The project's folder moved: point the project at its new place (S03 "fix path"). */
export const ProjectRelocate = command(
  "project.relocate",
  z.object({
    projectId: ProjectId,
    rootPath: z.string().check(z.trim(), z.minLength(1), z.maxLength(4096)),
  }),
);
/** Git's ref-name rules that matter as the user types; git checks the rest when it creates it. */
function isBranchName(name: string): boolean {
  if (name.startsWith("-") || name.endsWith(".") || name.endsWith("/") || name.endsWith(".lock")) {
    return false;
  }
  if (name.includes("..") || name.includes("//") || name.includes("@{")) return false;
  for (const ch of name) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || " ~^:?*[\\".includes(ch)) return false;
  }
  return true;
}

export const BranchName = z
  .string()
  .check(
    z.trim(),
    z.minLength(1),
    z.maxLength(200),
    z.refine(isBranchName, "not a valid branch name"),
  );

export const ThreadBinding = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project-root") }),
  z.object({
    kind: z.literal("new-worktree"),
    branchName: BranchName,
    /** What the branch starts from; the project's current HEAD when absent. */
    baseRef: z.optional(z.string().check(z.trim(), z.minLength(1), z.maxLength(200))),
  }),
]);
export type ThreadBinding = z.infer<typeof ThreadBinding>;

export const ThreadCreate = command(
  "thread.create",
  z.object({
    projectId: ProjectId,
    instanceId: z.optional(InstanceId),
    title: z.optional(Title),
    binding: z.optional(ThreadBinding),
    /** The open thread's account: used when no default and no explicit account apply. */
    openInstanceId: z.optional(InstanceId),
    /** The highest mode the thread may start in; the server sets it to the device's ceiling. */
    modeCeiling: z.optional(RuntimeMode),
  }),
);
/**
 * Turns a thread of the "No project" project into a project of its own, rooted at the thread's
 * folder and named after the thread unless a name is given.
 */
export const ThreadPromote = command(
  "thread.promote",
  z.object({ threadId: ThreadId, name: z.optional(Title) }),
);
/**
 * Moves a thread of the "No project" project into an existing project: it works in that
 * project's folder from its next message, in a new conversation that starts with a summary.
 * Files in its old folder are not copied; `removeFolder` deletes that folder.
 */
export const ThreadMove = command(
  "thread.move",
  z.object({
    threadId: ThreadId,
    projectId: ProjectId,
    removeFolder: z._default(z.boolean(), false),
  }),
);
export const ThreadSetModel = command(
  "thread.setModel",
  z.object({ threadId: ThreadId, modelSelection: ModelSelection }),
);
export const ThreadSetRuntimeMode = command(
  "thread.setRuntimeMode",
  z.object({ threadId: ThreadId, runtimeMode: RuntimeMode }),
);
export const ThreadSetInstance = command(
  "thread.setInstance",
  z.object({ threadId: ThreadId, instanceId: InstanceId }),
);

const InstanceLabel = z.string().check(z.trim(), z.minLength(1), z.maxLength(80));
/** An absolute folder; empty clears the setting (the provider's default home). */
const HomeDir = z.string().check(z.trim(), z.maxLength(4096));
/** A CLI path; empty clears the setting (the CLI found on the PATH). */
const BinaryPath = z.string().check(z.trim(), z.maxLength(4096));
/** Variable names, or prefixes ending in `*`; null clears the list (05 rule 5). */
const EnvAllowlist = z.nullable(
  z
    .array(z.string().check(z.trim(), z.regex(/^[A-Za-z_][A-Za-z0-9_]*\*?$/)))
    .check(z.maxLength(200)),
);
/** Arguments for an ACP agent's command; an empty list clears them (the registry's own). */
const LaunchArgs = z.nullable(z.array(z.string().check(z.maxLength(1000))).check(z.maxLength(50)));
/** Model ids in place of the provider's list; an empty list goes back to it (decision 292). */
const ModelIds = z
  .array(z.string().check(z.trim(), z.minLength(1), z.maxLength(200), z.regex(/^\S+$/)))
  .check(z.maxLength(MAX_ACCOUNT_MODELS));
const InstanceOptions = {
  binaryPath: z.optional(BinaryPath),
  launchArgs: z.optional(LaunchArgs),
  envAllowlist: z.optional(EnvAllowlist),
  customModels: z.optional(ModelIds),
  /** Models left out of the picker; an empty list shows them all (decision 295). */
  hiddenModels: z.optional(ModelIds),
  logo: z.optional(z.nullable(AccountLogo)),
  accentColor: z.optional(z.nullable(AccentColor)),
  mark: z.optional(z.nullable(AccountMark)),
};
export const InstanceAdd = command(
  "instance.add",
  z.object({
    kind: z.string().check(z.minLength(1), z.maxLength(40)),
    label: InstanceLabel,
    homeDir: z.optional(HomeDir),
    ...InstanceOptions,
  }),
);
export const InstanceUpdate = command(
  "instance.update",
  z.object({
    instanceId: InstanceId,
    label: z.optional(InstanceLabel),
    homeDir: z.optional(HomeDir),
    ...InstanceOptions,
    /** One of its models' speeds, or Standard; null follows the CLI's own (decision 332). */
    speed: z.optional(z.nullable(z.string().check(z.minLength(1), z.maxLength(80)))),
  }),
);
/** Installing a theme with an id already used replaces it (10, themes). */
export const ThemeInstall = command("theme.install", z.object({ theme: ThemeView }));
export const ThemeUninstall = command("theme.uninstall", z.object({ themeId: z.string() }));

const ActionFields = {
  label: z.string().check(z.trim(), z.minLength(1), z.maxLength(80)),
  command: z.string().check(z.trim(), z.minLength(1), z.maxLength(4000)),
  icon: z._default(ProjectActionIcon, "play"),
  runOnWorktreeCreate: z._default(z.boolean(), false),
  runOnSettle: z._default(z.boolean(), false),
  stopOnSettle: z._default(z.boolean(), false),
  background: z._default(z.boolean(), false),
  previewUrl: z._default(z.nullable(z.url().check(z.maxLength(2000))), null),
  openPreviewOnRun: z._default(z.boolean(), false),
};
/** A global action (no projectId) or one for a project (03, project action). */
export const ProjectActionCreate = command(
  "projectAction.create",
  z.object({ projectId: z._default(z.nullable(ProjectId), null), ...ActionFields }),
);
export const ProjectActionUpdate = command(
  "projectAction.update",
  z.object({
    actionId: ProjectActionId,
    label: z.optional(ActionFields.label),
    command: z.optional(ActionFields.command),
    icon: z.optional(ProjectActionIcon),
    runOnWorktreeCreate: z.optional(z.boolean()),
    runOnSettle: z.optional(z.boolean()),
    stopOnSettle: z.optional(z.boolean()),
    background: z.optional(z.boolean()),
    previewUrl: z.optional(z.nullable(z.url().check(z.maxLength(2000)))),
    openPreviewOnRun: z.optional(z.boolean()),
  }),
);
/** The new order of one list: the global actions, or one project's (07, reorder). */
export const ProjectActionReorder = command(
  "projectAction.reorder",
  z.object({
    projectId: z.nullable(ProjectId),
    orderedActionIds: z.array(ProjectActionId).check(z.maxLength(500)),
  }),
);
export const ProjectActionDelete = command(
  "projectAction.delete",
  z.object({ actionId: ProjectActionId }),
);

const ScheduleFields = {
  label: z.string().check(z.trim(), z.minLength(1), z.maxLength(80)),
  prompt: z.string().check(z.trim(), z.minLength(1), z.maxLength(100_000)),
  recurrence: ScheduleRecurrence,
  timeZone: TimeZone,
  threadId: z.nullable(ThreadId),
  instanceId: z.nullable(InstanceId),
};
/** A scheduled task (M8). Starts enabled. */
export const ScheduleCreate = command(
  "schedule.create",
  z.object({ projectId: ProjectId, ...ScheduleFields }),
);
export const ScheduleUpdate = command(
  "schedule.update",
  z.object({
    scheduleId: ScheduleId,
    label: z.optional(ScheduleFields.label),
    prompt: z.optional(ScheduleFields.prompt),
    recurrence: z.optional(ScheduleFields.recurrence),
    timeZone: z.optional(ScheduleFields.timeZone),
    threadId: z.optional(ScheduleFields.threadId),
    instanceId: z.optional(ScheduleFields.instanceId),
  }),
);
export const ScheduleSetEnabled = command(
  "schedule.setEnabled",
  z.object({ scheduleId: ScheduleId, enabled: z.boolean() }),
);
export const ScheduleDelete = command("schedule.delete", z.object({ scheduleId: ScheduleId }));
/** Run it once now; the schedule itself is unchanged. */
export const ScheduleRunNow = command("schedule.runNow", z.object({ scheduleId: ScheduleId }));

/** The account new threads in this project use; null clears it (05). */
export const ProjectSetDefaultInstance = command(
  "project.setDefaultInstance",
  z.object({ projectId: ProjectId, instanceId: z.nullable(InstanceId) }),
);
/** A project's defaults for new threads: its account and the rest at once (decision 246). */
export const ProjectSetThreadDefaults = command(
  "project.setThreadDefaults",
  z.object({
    projectId: ProjectId,
    instanceId: z.nullable(InstanceId),
    threadDefaults: ProjectThreadDefaults,
  }),
);
/** The module board every thread shows; checked against the board rules (decisions 182, 190). */
export const BoardSet = command("board.set", z.object({ board: Board }));
/** A custom module's name in the module list (decision 319). */
export const ModuleRename = command(
  "module.rename",
  z.object({
    moduleId: CustomModuleId,
    name: z.string().check(z.trim(), z.minLength(1), z.maxLength(MODULE_NAME_LIMIT)),
  }),
);
/** Deletes a custom module and its data, and takes it off the board. */
export const ModuleRemove = command("module.remove", z.object({ moduleId: CustomModuleId }));
/** Switches one of a module's powers off or back on (decision 323). */
export const ModuleSetPower = command(
  "module.setPower",
  z.object({ moduleId: CustomModuleId, power: ModulePower, on: z.boolean() }),
);
export const InstanceSetEnabled = command(
  "instance.setEnabled",
  z.object({ instanceId: InstanceId, enabled: z.boolean() }),
);
/** Turns one claude.ai connector, or all of them, off or on for an account (decision 272). */
export const InstanceSetConnectors = command(
  "instance.setConnectors",
  z.object({
    instanceId: InstanceId,
    all: z.optional(z.boolean()),
    connector: z.optional(
      z.object({ name: z.string().check(z.minLength(1), z.maxLength(200)), off: z.boolean() }),
    ),
  }),
);
/** Turns one of this machine's MCP servers on or off for a Claude account (decision 280). */
export const InstanceSetLocalMcp = command(
  "instance.setLocalMcp",
  z.object({
    instanceId: InstanceId,
    name: z.string().check(z.minLength(1), z.maxLength(200)),
    /** For a server that belongs to one project (decision 311). */
    projectId: z.optional(ProjectId),
    /** The fingerprint of the project file's entry being turned on or off (decision 312). */
    approval: z.optional(z.string().check(z.minLength(1), z.maxLength(64))),
    on: z.boolean(),
  }),
);
export const InstanceRemove = command("instance.remove", z.object({ instanceId: InstanceId }));

/**
 * Clears a thread away (decision 364): it leaves every list, and its history stays in the
 * database. A thread at work cannot be cleared.
 */
export const ThreadArchive = command("thread.archive", z.object({ threadId: ThreadId }));
export const ThreadDelete = command(
  "thread.delete",
  z.object({
    threadId: ThreadId,
    removeWorktree: z._default(z.boolean(), false),
    /** Remove the worktree even with uncommitted changes (the confirmation lists them). */
    force: z._default(z.boolean(), false),
  }),
);
/**
 * Takes finished subagents off the Sub-agents module (decision 358): one, or all of them. Their
 * cards in the conversation stay.
 */
export const ThreadClearSubagents = command(
  "thread.clearSubagents",
  z.object({ threadId: ThreadId, itemId: z.optional(ItemId) }),
);
export const ThreadRename = command(
  "thread.rename",
  z.object({ threadId: ThreadId, title: Title }),
);
/** The thread was on screen in a focused window (03, unread); never moves backwards. */
export const ThreadMarkRead = command("thread.markRead", z.object({ threadId: ThreadId }));
/** A page an http(s) URL names, for the built-in preview (M8). */
export const PreviewUrl = z
  .string()
  .check(
    z.trim(),
    z.maxLength(2000),
    z.regex(/^https?:\/\/[^\s/?#]+[^\s]*$/i, "Use an http:// or https:// address."),
  );
/** Shows a page in the thread's preview panel; null clears it. */
export const ThreadSetPreview = command(
  "thread.setPreview",
  z.object({ threadId: ThreadId, url: z.nullable(PreviewUrl) }),
);
export const ThreadSetPinned = command(
  "thread.setPinned",
  z.object({ threadId: ThreadId, pinned: z.boolean() }),
);
/** Puts a finished thread away under "Settled", or brings it back (decision 214). */
export const ThreadSetSettled = command(
  "thread.setSettled",
  z.object({ threadId: ThreadId, settled: z.boolean() }),
);
export const RunSend = command(
  "run.send",
  z.object({
    threadId: ThreadId,
    text: z.string().check(z.trim(), z.minLength(1), z.maxLength(100_000)),
    attachmentIds: z._default(z.array(AttachmentId), []),
  }),
);

export const RunInterrupt = command(
  "run.interrupt",
  z.object({ threadId: ThreadId, runId: RunId, force: z._default(z.boolean(), false) }),
);
export const RunCancelQueued = command("run.cancelQueued", z.object({ runId: RunId }));
export const RunResumeQueue = command("run.resumeQueue", z.object({ threadId: ThreadId }));
export const RunSteer = command(
  "run.steer",
  z.object({
    threadId: ThreadId,
    runId: RunId,
    text: z.string().check(z.trim(), z.minLength(1), z.maxLength(100_000)),
    attachmentIds: z._default(z.array(AttachmentId), []),
  }),
);
/** A slash command starts a turn of its own, so it is queued and never steered (04). */
export const isSlashCommand = (text: string) => /^\/[\w:-]+(\s|$)/.test(text.trim());
/** A queued message goes into the running turn instead of waiting for it to end. */
export const RunSteerQueued = command("run.steerQueued", z.object({ runId: RunId }));
/** `instanceId` moves the idle thread to another account first, as `thread.setInstance` does. */
export const RunRetry = command(
  "run.retry",
  z.object({ runId: RunId, instanceId: z.optional(InstanceId) }),
);
/** Retry a usage-limited run by itself once the limit resets, or stop waiting (05 rule 17). */
export const RunRetryAtReset = command("run.retryAtReset", z.object({ runId: RunId }));
export const RunCancelRetryAtReset = command("run.cancelRetryAtReset", z.object({ runId: RunId }));
export const AskRespond = command("ask.respond", z.object({ askId: AskId, answer: AskAnswer }));
export const CheckpointRollback = command(
  "checkpoint.rollback",
  z.object({
    threadId: ThreadId,
    targetRunId: RunId,
    /** Back to the state before that run, or the state at its end. */
    position: z.enum(["before", "after"]),
    /** The user confirmed discarding edits made after the latest checkpoint. */
    discardLocalChanges: z._default(z.boolean(), false),
    /**
     * False rewinds the conversation only and leaves the files as they are, so it needs no
     * checkpoint (editing a message, decision 378).
     */
    restoreFiles: z._default(z.boolean(), true),
  }),
);
export const CheckpointRestoreFiles = command(
  "checkpoint.restoreFiles",
  z.object({
    threadId: ThreadId,
    checkpointId: CheckpointId,
    discardLocalChanges: z._default(z.boolean(), false),
  }),
);

/** Domain commands a client may send (the subset implemented so far of the catalog in 14). */
export const ClientCommand = z.discriminatedUnion("type", [
  ProjectCreate,
  ProjectRemove,
  ProjectRename,
  ProjectRelocate,
  ThreadCreate,
  ThreadRename,
  ThreadClearSubagents,
  ThreadMarkRead,
  ThreadSetPinned,
  ThreadSetSettled,
  ThreadSetPreview,
  ThreadArchive,
  ThreadDelete,
  ThreadPromote,
  ThreadMove,
  ThreadSetModel,
  ThreadSetRuntimeMode,
  ThreadSetInstance,
  InstanceAdd,
  InstanceUpdate,
  ProjectSetDefaultInstance,
  ProjectSetThreadDefaults,
  BoardSet,
  ModuleRename,
  ModuleRemove,
  ModuleSetPower,
  ProjectActionCreate,
  ProjectActionUpdate,
  ProjectActionReorder,
  ProjectActionDelete,
  ScheduleCreate,
  ScheduleUpdate,
  ScheduleSetEnabled,
  ScheduleDelete,
  ScheduleRunNow,
  ThemeInstall,
  ThemeUninstall,
  InstanceSetEnabled,
  InstanceSetConnectors,
  InstanceSetLocalMcp,
  InstanceRemove,
  RunSend,
  RunInterrupt,
  RunCancelQueued,
  RunResumeQueue,
  RunSteer,
  RunSteerQueued,
  RunRetry,
  RunRetryAtReset,
  RunCancelRetryAtReset,
  AskRespond,
  CheckpointRollback,
  CheckpointRestoreFiles,
]);
export type ClientCommand = z.infer<typeof ClientCommand>;
export type ClientCommandType = ClientCommand["type"];
export type CommandPayload<T extends ClientCommandType> = Extract<
  ClientCommand,
  { type: T }
>["payload"];
/** Payload as the caller writes it, before defaults are applied. */
export type CommandInput<T extends ClientCommandType> = Extract<
  z.input<typeof ClientCommand>,
  { type: T }
>["payload"];

export const commandScopes: Readonly<Record<ClientCommandType, Scope>> = {
  "project.create": "admin",
  "project.remove": "admin",
  // Its name in the list, as for a thread.
  "project.rename": "run",
  "project.relocate": "admin",
  "thread.create": "run",
  "thread.rename": "run",
  "thread.clearSubagents": "run",
  "thread.markRead": "read",
  "thread.setPinned": "run",
  "thread.setSettled": "run",
  "thread.setPreview": "run",
  // History stays; nothing on disk is touched.
  "thread.archive": "run",
  "thread.delete": "admin",
  // It makes a project, as project.create does.
  "thread.promote": "admin",
  // It can delete the thread's old folder, as thread.delete can.
  "thread.move": "admin",
  "thread.setModel": "run",
  "thread.setRuntimeMode": "run",
  "thread.setInstance": "run",
  "instance.add": "admin",
  "project.setDefaultInstance": "admin",
  "project.setThreadDefaults": "admin",
  // How the board looks, not what runs: like reordering project actions.
  "board.set": "run",
  // Its name in the list, like the board itself.
  "module.rename": "run",
  // It deletes what the module kept.
  "module.remove": "admin",
  // What a module may do on this server: as much as removing it.
  "module.setPower": "admin",
  "projectAction.create": "admin",
  "projectAction.update": "admin",
  "projectAction.reorder": "run",
  "projectAction.delete": "admin",
  // A schedule sends prompts unattended, so making or changing one is an admin action.
  "schedule.create": "admin",
  "schedule.update": "admin",
  "schedule.setEnabled": "admin",
  "schedule.delete": "admin",
  "schedule.runNow": "run",
  "theme.install": "admin",
  "theme.uninstall": "admin",
  "instance.update": "admin",
  "instance.setEnabled": "admin",
  "instance.setConnectors": "admin",
  "instance.setLocalMcp": "admin",
  "instance.remove": "admin",
  "run.send": "run",
  "run.interrupt": "run",
  "run.cancelQueued": "run",
  "run.resumeQueue": "run",
  "run.steer": "run",
  "run.steerQueued": "run",
  "run.retry": "run",
  "run.retryAtReset": "run",
  "run.cancelRetryAtReset": "run",
  "ask.respond": "run",
  "checkpoint.rollback": "files-write",
  "checkpoint.restoreFiles": "files-write",
};
