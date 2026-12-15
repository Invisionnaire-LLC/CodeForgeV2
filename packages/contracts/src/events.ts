import { z } from "zod/mini";
import { Board } from "./board.ts";
import { EpochMs, ItemStatus, RunStartup, RuntimeMode, ThreadStatus } from "./domain.ts";
import {
  AccountLogo,
  AccountMark,
  AskAnswer,
  AskView,
  AuthState,
  CheckpointView,
  Connector,
  ConnectorsOff,
  ContextUsage,
  InstanceCapabilities,
  InstanceView,
  ItemPayload,
  ItemView,
  LocalMcpServer,
  MessageView,
  ModelCatalog,
  ModelSelection,
  ProjectActionView,
  ProjectThreadDefaults,
  ProjectView,
  RunFailure,
  RunView,
  ScheduleView,
  SkippedFile,
  ThemeView,
  ThreadView,
  ThreadWorktree,
  UsageLimit,
} from "./entities.ts";
import { ErrorCode } from "./errors.ts";
import {
  AskId,
  CheckpointId,
  CustomModuleId,
  InstanceId,
  ItemId,
  MessageId,
  ProjectActionId,
  ProjectId,
  RunId,
  ScheduleId,
  ThreadId,
} from "./ids.ts";
import { CustomModuleView } from "./modules.ts";

function event<const T extends string, P extends z.ZodMiniType>(type: T, payload: P) {
  return z.object({ type: z.literal(type), payload });
}

const AskClosed = z.object({
  askId: AskId,
  threadId: ThreadId,
  answer: z.nullable(AskAnswer),
  resolvedAt: EpochMs,
});

const RunEnded = z.object({
  runId: RunId,
  threadId: ThreadId,
  endedAt: EpochMs,
  failure: z.nullable(RunFailure),
});

/** Domain events: past-tense facts. Each has exactly one reducer on the server. */
export const DomainEvent = z.discriminatedUnion("type", [
  event("project.created", z.object({ project: ProjectView })),
  event("project.renamed", z.object({ projectId: ProjectId, name: z.string() })),
  event("project.removed", z.object({ projectId: ProjectId, removedAt: EpochMs })),
  /** `handoffThreadIds`: threads whose next turn starts a new conversation (05 rule 16). */
  event(
    "project.relocated",
    z.object({ projectId: ProjectId, rootPath: z.string(), handoffThreadIds: z.array(ThreadId) }),
  ),
  event("thread.created", z.object({ thread: ThreadView })),
  event(
    "thread.renamed",
    z.object({
      threadId: ThreadId,
      title: z.string(),
      /** Generated titles never replace one the user chose; absent means the user's. */
      source: z.optional(z.enum(["auto", "user"])),
    }),
  ),
  event("thread.archived", z.object({ threadId: ThreadId, archivedAt: EpochMs })),
  event("thread.deleted", z.object({ threadId: ThreadId, deletedAt: EpochMs })),
  event("thread.modelChanged", z.object({ threadId: ThreadId, modelSelection: ModelSelection })),
  event("thread.runtimeModeChanged", z.object({ threadId: ThreadId, runtimeMode: RuntimeMode })),
  /** `handoff`: the new account cannot continue the old conversation; the next turn summarizes. */
  event(
    "thread.instanceChanged",
    z.object({
      threadId: ThreadId,
      instanceId: InstanceId,
      handoff: z.boolean(),
      modelSelection: ModelSelection,
    }),
  ),
  event("thread.handoffDone", z.object({ threadId: ThreadId })),
  event("thread.contextUpdated", z.object({ threadId: ThreadId, context: ContextUsage })),
  event("instance.added", z.object({ instance: InstanceView })),
  event(
    "instance.updated",
    z.object({
      instanceId: InstanceId,
      label: z.optional(z.string()),
      homeDir: z.optional(z.nullable(z.string())),
      enabled: z.optional(z.boolean()),
      binaryPath: z.optional(z.nullable(z.string())),
      envAllowlist: z.optional(z.nullable(z.array(z.string()))),
      launchArgs: z.optional(z.nullable(z.array(z.string()))),
      customModels: z.optional(z.array(z.string())),
      hiddenModels: z.optional(z.array(z.string())),
      speed: z.optional(z.nullable(z.string())),
      logo: z.optional(z.nullable(AccountLogo)),
      accentColor: z.optional(z.nullable(z.string())),
      mark: z.optional(z.nullable(AccountMark)),
    }),
  ),
  event("projectAction.created", z.object({ action: ProjectActionView })),
  event(
    "projectAction.updated",
    z.object({
      actionId: ProjectActionId,
      patch: z.partial(z.omit(ProjectActionView, { id: true, projectId: true, sortOrder: true })),
    }),
  ),
  event(
    "projectAction.reordered",
    z.object({
      projectId: z.nullable(ProjectId),
      orderedActionIds: z.array(ProjectActionId),
    }),
  ),
  event("projectAction.deleted", z.object({ actionId: ProjectActionId })),
  event("schedule.created", z.object({ schedule: ScheduleView })),
  event(
    "schedule.updated",
    z.object({
      scheduleId: ScheduleId,
      patch: z.partial(z.omit(ScheduleView, { id: true, projectId: true, createdAt: true })),
    }),
  ),
  event("schedule.deleted", z.object({ scheduleId: ScheduleId })),
  /** It ran: the thread and run it started, or why it could not; and when it runs next. */
  event(
    "schedule.fired",
    z.object({
      scheduleId: ScheduleId,
      at: EpochMs,
      threadId: z.nullable(ThreadId),
      runId: z.nullable(RunId),
      error: z.nullable(ErrorCode),
      nextRunAt: z.nullable(EpochMs),
      enabled: z.boolean(),
    }),
  ),
  event("theme.installed", z.object({ theme: ThemeView })),
  event("theme.uninstalled", z.object({ themeId: z.string() })),
  event(
    "project.defaultInstanceChanged",
    z.object({ projectId: ProjectId, instanceId: z.nullable(InstanceId) }),
  ),
  event(
    "project.threadDefaultsChanged",
    z.object({
      projectId: ProjectId,
      instanceId: z.nullable(InstanceId),
      threadDefaults: z.nullable(ProjectThreadDefaults),
    }),
  ),
  // Per-project boards before decision 190; kept so stored events still read.
  event("project.boardChanged", z.object({ projectId: ProjectId, board: Board })),
  event("board.changed", z.object({ board: Board })),
  // Custom modules made with an agent (decision 319).
  event("module.saved", z.object({ module: CustomModuleView })),
  event("module.renamed", z.object({ moduleId: CustomModuleId, name: z.string(), at: EpochMs })),
  event("module.removed", z.object({ moduleId: CustomModuleId })),
  event("instance.removed", z.object({ instanceId: InstanceId })),
  event(
    "instance.authChanged",
    z.object({
      instanceId: InstanceId,
      authState: AuthState,
      identity: z.nullable(z.string()),
      /** Left out by events written before decision 294. */
      gateway: z.optional(z.nullable(z.string())),
    }),
  ),
  event(
    "instance.limitsUpdated",
    z.object({ instanceId: InstanceId, limits: z.array(UsageLimit) }),
  ),
  event("instance.catalogChanged", z.object({ instanceId: InstanceId, catalog: ModelCatalog })),
  event(
    "instance.connectorsChanged",
    z.object({ instanceId: InstanceId, connectors: z.array(Connector) }),
  ),
  event(
    "instance.connectorsOffChanged",
    z.object({ instanceId: InstanceId, connectorsOff: ConnectorsOff }),
  ),
  event(
    "instance.localMcpChanged",
    z.object({ instanceId: InstanceId, servers: z.array(LocalMcpServer) }),
  ),
  event(
    "instance.localMcpOnChanged",
    z.object({ instanceId: InstanceId, on: z.array(z.string()) }),
  ),
  event(
    "instance.healthChanged",
    z.object({
      instanceId: InstanceId,
      available: z.boolean(),
      detail: z.nullable(z.string()),
      cliVersion: z.nullable(z.string()),
      capabilities: InstanceCapabilities,
    }),
  ),
  // A null worktree: a defaulted one that could not be made, so the thread works in the project.
  event(
    "thread.worktreeUpdated",
    z.object({ threadId: ThreadId, worktree: z.nullable(ThreadWorktree) }),
  ),
  // A thread of "No project" moved to a project, with its schedules, and works in that project's
  // root, so it has no worktree of its own any more. The project is a new one at the thread's
  // folder, or an existing one: then the folder changed, and `handoff` makes the next turn start
  // a new conversation with a summary (05 rule 16).
  event(
    "thread.projectChanged",
    z.object({
      threadId: ThreadId,
      projectId: ProjectId,
      worktree: z.nullable(ThreadWorktree),
      handoff: z._default(z.boolean(), false),
    }),
  ),
  event(
    "thread.statusChanged",
    z.object({
      threadId: ThreadId,
      status: ThreadStatus,
      lastActivityAt: EpochMs,
      /** A run settled or an ask opened: the thread is unread until a client shows it. */
      attention: z.optional(z.boolean()),
    }),
  ),
  event("thread.read", z.object({ threadId: ThreadId, at: EpochMs })),
  event("thread.pinned", z.object({ threadId: ThreadId, pinned: z.boolean() })),
  /** The thread was put away as done (a time) or brought back (null); decision 214. */
  event("thread.settled", z.object({ threadId: ThreadId, settledAt: z.nullable(EpochMs) })),
  event("thread.previewChanged", z.object({ threadId: ThreadId, url: z.nullable(z.string()) })),
  event(
    "thread.queuePaused",
    z.object({ threadId: ThreadId, reason: z.enum(["stop", "recovery"]) }),
  ),
  event("thread.queueResumed", z.object({ threadId: ThreadId })),
  event("run.queued", z.object({ run: RunView, message: z.nullable(MessageView) })),
  /**
   * A queued run left the queue before it started. Cancelled, its text goes back to the composer;
   * `steered`, its message goes on into the running turn (`message.steered` follows).
   */
  event(
    "run.dequeued",
    z.object({
      runId: RunId,
      threadId: ThreadId,
      messageId: z.nullable(MessageId),
      text: z.string(),
      steered: z.optional(z.boolean()),
    }),
  ),
  event("run.retried", z.object({ runId: RunId, threadId: ThreadId })),
  /** The user chose to retry a usage-limited run once the limit resets (05 rule 17). */
  event("run.retryScheduled", z.object({ runId: RunId, threadId: ThreadId, at: EpochMs })),
  event("run.retryUnscheduled", z.object({ runId: RunId, threadId: ThreadId })),
  /** The run's process was lost and the run will continue (by resuming) as a new attempt. */
  event(
    "run.recovering",
    z.object({ runId: RunId, threadId: ThreadId, recoveries: z.int().check(z.positive()) }),
  ),
  event(
    "message.steered",
    z.object({
      threadId: ThreadId,
      runId: RunId,
      message: MessageView,
      state: z.enum(["pending", "delivered", "requeued"]),
    }),
  ),
  /** `nativeSessionId: null` forgets the conversation: the next turn starts a fresh one. */
  event(
    "session.updated",
    z.object({
      threadId: ThreadId,
      instanceId: InstanceId,
      nativeSessionId: z.nullable(z.string()),
    }),
  ),
  event("checkpoint.pending", z.object({ checkpoint: CheckpointView })),
  event(
    "checkpoint.captured",
    z.object({
      checkpointId: CheckpointId,
      threadId: ThreadId,
      runId: z.nullable(RunId),
      /** The checkpoint the workspace matched before this one: the base of the run's diff. */
      parentId: z.nullable(CheckpointId),
      commit: z.string(),
      tree: z.string(),
      skipped: z.array(SkippedFile),
    }),
  ),
  /** The workspace was written back to a checkpoint (rollback or restore files). */
  event(
    "checkpoint.restored",
    z.object({
      checkpointId: CheckpointId,
      threadId: ThreadId,
      written: z.int().check(z.nonnegative()),
      deleted: z.int().check(z.nonnegative()),
    }),
  ),
  event(
    "checkpoint.failed",
    z.object({
      checkpointId: CheckpointId,
      threadId: ThreadId,
      runId: z.nullable(RunId),
      error: z.string(),
      /** The workspace cannot be checkpointed at all (not a git repository): not an error. */
      unavailable: z.boolean(),
    }),
  ),
  /** Runs after the rollback point leave the conversation; they stay stored, hidden (03). */
  event(
    "run.rolledBack",
    z.object({ threadId: ThreadId, runIds: z.array(RunId), rolledBackAt: EpochMs }),
  ),
  event(
    "run.attemptStarted",
    z.object({ runId: RunId, threadId: ThreadId, attempt: z.int().check(z.positive()) }),
  ),
  event("run.started", z.object({ runId: RunId, threadId: ThreadId, startedAt: EpochMs })),
  event(
    "run.startupChanged",
    z.object({ runId: RunId, threadId: ThreadId, startup: z.nullable(RunStartup) }),
  ),
  event("run.waiting", z.object({ runId: RunId, threadId: ThreadId, reason: z.enum(["ask"]) })),
  event("run.resumed", z.object({ runId: RunId, threadId: ThreadId })),
  event(
    "run.stopRequested",
    z.object({ runId: RunId, threadId: ThreadId, force: z.boolean(), requestedAt: EpochMs }),
  ),
  event("run.completed", RunEnded),
  event("run.failed", RunEnded),
  event("run.interrupted", RunEnded),
  event("ask.opened", z.object({ ask: AskView })),
  event("ask.resolved", AskClosed),
  event("ask.declined", AskClosed),
  event("ask.withdrawn", AskClosed),
  event("ask.dismissed", AskClosed),
  event("item.opened", z.object({ item: ItemView })),
  event(
    "item.updated",
    z.object({ itemId: ItemId, threadId: ThreadId, payload: ItemPayload, status: ItemStatus }),
  ),
  event(
    "item.closed",
    z.object({
      itemId: ItemId,
      threadId: ThreadId,
      status: ItemStatus,
      endedAt: EpochMs,
      payload: ItemPayload,
    }),
  ),
]);
export type DomainEvent = z.infer<typeof DomainEvent>;
export type DomainEventType = DomainEvent["type"];
export type EventOf<T extends DomainEventType> = Extract<DomainEvent, { type: T }>;
