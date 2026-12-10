import { z } from "zod";
import { Board } from "./board.ts";
import type { Scope } from "./domain.ts";
import { RuntimeMode } from "./domain.ts";
import {
  AccentColor,
  AccountMark,
  AskAnswer,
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
  InstanceId,
  ProjectActionId,
  ProjectId,
  RunId,
  ScheduleId,
  ThreadId,
} from "./ids.ts";

function command<const T extends string, P extends z.ZodType>(type: T, payload: P) {
  return z.object({ type: z.literal(type), payload });
}

const Title = z.string().trim().min(1).max(200);

export const ProjectCreate = command(
  "project.create",
  z.object({ rootPath: z.string().min(1).max(4096), name: Title.optional() }),
);
export const ProjectRemove = command("project.remove", z.object({ projectId: ProjectId }));
/** The project's folder moved: point the project at its new place (S03 "fix path"). */
export const ProjectRelocate = command(
  "project.relocate",
  z.object({ projectId: ProjectId, rootPath: z.string().trim().min(1).max(4096) }),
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
  .trim()
  .min(1)
  .max(200)
  .refine(isBranchName, "not a valid branch name");

export const ThreadBinding = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("project-root") }),
  z.object({
    kind: z.literal("new-worktree"),
    branchName: BranchName,
    /** What the branch starts from; the project's current HEAD when absent. */
    baseRef: z.string().trim().min(1).max(200).optional(),
  }),
]);
export type ThreadBinding = z.infer<typeof ThreadBinding>;

export const ThreadCreate = command(
  "thread.create",
  z.object({
    projectId: ProjectId,
    instanceId: InstanceId.optional(),
    title: Title.optional(),
    binding: ThreadBinding.optional(),
    /** The open thread's account: used when no default and no explicit account apply. */
    openInstanceId: InstanceId.optional(),
    /** The highest mode the thread may start in; the server sets it to the device's ceiling. */
    modeCeiling: RuntimeMode.optional(),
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

const InstanceLabel = z.string().trim().min(1).max(80);
/** An absolute folder; empty clears the setting (the provider's default home). */
const HomeDir = z.string().trim().max(4096);
/** A CLI path; empty clears the setting (the CLI found on the PATH). */
const BinaryPath = z.string().trim().max(4096);
/** Variable names, or prefixes ending in `*`; null clears the list (05 rule 5). */
const EnvAllowlist = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[A-Za-z_][A-Za-z0-9_]*\*?$/),
  )
  .max(200)
  .nullable();
/** Arguments for an ACP agent's command; an empty list clears them (the registry's own). */
const LaunchArgs = z.array(z.string().max(1000)).max(50).nullable();
const InstanceOptions = {
  binaryPath: BinaryPath.optional(),
  launchArgs: LaunchArgs.optional(),
  envAllowlist: EnvAllowlist.optional(),
  accentColor: AccentColor.nullable().optional(),
  mark: AccountMark.nullable().optional(),
};
export const InstanceAdd = command(
  "instance.add",
  z.object({
    kind: z.string().min(1).max(40),
    label: InstanceLabel,
    homeDir: HomeDir.optional(),
    ...InstanceOptions,
  }),
);
export const InstanceUpdate = command(
  "instance.update",
  z.object({
    instanceId: InstanceId,
    label: InstanceLabel.optional(),
    homeDir: HomeDir.optional(),
    ...InstanceOptions,
  }),
);
/** Installing a theme with an id already used replaces it (10, themes). */
export const ThemeInstall = command("theme.install", z.object({ theme: ThemeView }));
export const ThemeUninstall = command("theme.uninstall", z.object({ themeId: z.string() }));

const ActionFields = {
  label: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(4000),
  icon: ProjectActionIcon.default("play"),
  runOnWorktreeCreate: z.boolean().default(false),
  runOnSettle: z.boolean().default(false),
  stopOnSettle: z.boolean().default(false),
  background: z.boolean().default(false),
  previewUrl: z.url().max(2000).nullable().default(null),
  openPreviewOnRun: z.boolean().default(false),
};
/** A global action (no projectId) or one for a project (03, project action). */
export const ProjectActionCreate = command(
  "projectAction.create",
  z.object({ projectId: ProjectId.nullable().default(null), ...ActionFields }),
);
export const ProjectActionUpdate = command(
  "projectAction.update",
  z.object({
    actionId: ProjectActionId,
    label: ActionFields.label.optional(),
    command: ActionFields.command.optional(),
    icon: ProjectActionIcon.optional(),
    runOnWorktreeCreate: z.boolean().optional(),
    runOnSettle: z.boolean().optional(),
    stopOnSettle: z.boolean().optional(),
    background: z.boolean().optional(),
    previewUrl: z.url().max(2000).nullable().optional(),
    openPreviewOnRun: z.boolean().optional(),
  }),
);
/** The new order of one list: the global actions, or one project's (07, reorder). */
export const ProjectActionReorder = command(
  "projectAction.reorder",
  z.object({
    projectId: ProjectId.nullable(),
    orderedActionIds: z.array(ProjectActionId).max(500),
  }),
);
export const ProjectActionDelete = command(
  "projectAction.delete",
  z.object({ actionId: ProjectActionId }),
);

const ScheduleFields = {
  label: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(100_000),
  recurrence: ScheduleRecurrence,
  timeZone: TimeZone,
  threadId: ThreadId.nullable(),
  instanceId: InstanceId.nullable(),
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
    label: ScheduleFields.label.optional(),
    prompt: ScheduleFields.prompt.optional(),
    recurrence: ScheduleFields.recurrence.optional(),
    timeZone: ScheduleFields.timeZone.optional(),
    threadId: ScheduleFields.threadId.optional(),
    instanceId: ScheduleFields.instanceId.optional(),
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
  z.object({ projectId: ProjectId, instanceId: InstanceId.nullable() }),
);
/** A project's defaults for new threads: its account and the rest at once (decision 246). */
export const ProjectSetThreadDefaults = command(
  "project.setThreadDefaults",
  z.object({
    projectId: ProjectId,
    instanceId: InstanceId.nullable(),
    threadDefaults: ProjectThreadDefaults,
  }),
);
/** The module board every thread shows; checked against the board rules (decisions 182, 190). */
export const BoardSet = command("board.set", z.object({ board: Board }));
export const InstanceSetEnabled = command(
  "instance.setEnabled",
  z.object({ instanceId: InstanceId, enabled: z.boolean() }),
);
/** Turns one claude.ai connector, or all of them, off or on for an account (decision 272). */
export const InstanceSetConnectors = command(
  "instance.setConnectors",
  z.object({
    instanceId: InstanceId,
    all: z.boolean().optional(),
    connector: z.object({ name: z.string().min(1).max(200), off: z.boolean() }).optional(),
  }),
);
export const InstanceRemove = command("instance.remove", z.object({ instanceId: InstanceId }));

export const ThreadDelete = command(
  "thread.delete",
  z.object({
    threadId: ThreadId,
    removeWorktree: z.boolean().default(false),
    /** Remove the worktree even with uncommitted changes (the confirmation lists them). */
    force: z.boolean().default(false),
  }),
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
  .trim()
  .max(2000)
  .regex(/^https?:\/\/[^\s/?#]+[^\s]*$/i, "Use an http:// or https:// address.");
/** Shows a page in the thread's preview panel; null clears it. */
export const ThreadSetPreview = command(
  "thread.setPreview",
  z.object({ threadId: ThreadId, url: PreviewUrl.nullable() }),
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
    text: z.string().trim().min(1).max(100_000),
    attachmentIds: z.array(AttachmentId).default([]),
  }),
);

export const RunInterrupt = command(
  "run.interrupt",
  z.object({ threadId: ThreadId, runId: RunId, force: z.boolean().default(false) }),
);
export const RunCancelQueued = command("run.cancelQueued", z.object({ runId: RunId }));
export const RunResumeQueue = command("run.resumeQueue", z.object({ threadId: ThreadId }));
export const RunSteer = command(
  "run.steer",
  z.object({ threadId: ThreadId, runId: RunId, text: z.string().trim().min(1).max(100_000) }),
);
/** `instanceId` moves the idle thread to another account first, as `thread.setInstance` does. */
export const RunRetry = command(
  "run.retry",
  z.object({ runId: RunId, instanceId: InstanceId.optional() }),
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
    discardLocalChanges: z.boolean().default(false),
  }),
);
export const CheckpointRestoreFiles = command(
  "checkpoint.restoreFiles",
  z.object({
    threadId: ThreadId,
    checkpointId: CheckpointId,
    discardLocalChanges: z.boolean().default(false),
  }),
);

/** Domain commands a client may send (the subset implemented so far of the catalog in 14). */
export const ClientCommand = z.discriminatedUnion("type", [
  ProjectCreate,
  ProjectRemove,
  ProjectRelocate,
  ThreadCreate,
  ThreadRename,
  ThreadMarkRead,
  ThreadSetPinned,
  ThreadSetSettled,
  ThreadSetPreview,
  ThreadDelete,
  ThreadSetModel,
  ThreadSetRuntimeMode,
  ThreadSetInstance,
  InstanceAdd,
  InstanceUpdate,
  ProjectSetDefaultInstance,
  ProjectSetThreadDefaults,
  BoardSet,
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
  InstanceRemove,
  RunSend,
  RunInterrupt,
  RunCancelQueued,
  RunResumeQueue,
  RunSteer,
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
  "project.relocate": "admin",
  "thread.create": "run",
  "thread.rename": "run",
  "thread.markRead": "read",
  "thread.setPinned": "run",
  "thread.setSettled": "run",
  "thread.setPreview": "run",
  "thread.delete": "admin",
  "thread.setModel": "run",
  "thread.setRuntimeMode": "run",
  "thread.setInstance": "run",
  "instance.add": "admin",
  "project.setDefaultInstance": "admin",
  "project.setThreadDefaults": "admin",
  // How the board looks, not what runs: like reordering project actions.
  "board.set": "run",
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
  "instance.remove": "admin",
  "run.send": "run",
  "run.interrupt": "run",
  "run.cancelQueued": "run",
  "run.resumeQueue": "run",
  "run.steer": "run",
  "run.retry": "run",
  "run.retryAtReset": "run",
  "run.cancelRetryAtReset": "run",
  "ask.respond": "run",
  "checkpoint.rollback": "files-write",
  "checkpoint.restoreFiles": "files-write",
};
