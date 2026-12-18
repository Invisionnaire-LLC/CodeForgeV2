import type {
  AskId,
  AskView,
  AttachmentId,
  AttachmentRef,
  Board,
  CheckpointId,
  CheckpointView,
  CommandId,
  CommandResult,
  CustomModuleId,
  CustomModuleView,
  DomainEvent,
  EventEnvelope,
  InstanceId,
  InstanceView,
  ItemId,
  ItemView,
  JobId,
  MessageId,
  MessageView,
  ProjectActionId,
  ProjectActionView,
  ProjectId,
  ProjectView,
  RunId,
  RunView,
  ScheduleId,
  ScheduleView,
  ThemeView,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";

export interface ProjectRecord extends ProjectView {
  /** Canonical root used for duplicate detection (case-folded on Windows). */
  rootKey: string;
  removedAt: number | null;
}

export interface AskRecord extends AskView {
  /** Provider-native request reference, scoped to the run. Never sent to clients. */
  nativeRef: string;
}

export interface ItemRecord extends ItemView {
  /** Provider-native item reference, scoped to the run. Never sent to clients. */
  nativeRef: string | null;
}

/** An uploaded file: its place in the data directory stays on the server. */
export interface AttachmentRecord extends AttachmentRef {
  path: string;
  messageId: MessageId | null;
}

export interface CheckpointRecord extends CheckpointView {
  /** The checkpoint the workspace matched before this one was taken. */
  parentId: CheckpointId | null;
  commit: string | null;
  tree: string | null;
}

/** Queries the deciders and job handlers need. Implemented over the projection tables. */
export interface ReadModel {
  project(id: ProjectId): ProjectRecord | null;
  activeProjectByRootKey(rootKey: string): ProjectRecord | null;
  maxProjectSortOrder(): number;
  unarchivedThreadIds(projectId: ProjectId): ThreadId[];
  thread(id: ThreadId): ThreadView | null;
  run(id: RunId): RunView | null;
  /** The run in starting, running or waiting, if any. */
  activeRun(threadId: ThreadId): RunView | null;
  /** The earliest queued run by ordinal. */
  nextQueuedRun(threadId: ThreadId): RunView | null;
  /** The newest run by ordinal, whatever its status. */
  lastRun(threadId: ThreadId): RunView | null;
  maxRunOrdinal(threadId: ThreadId): number;
  userMessageOfRun(runId: RunId): MessageView | null;
  message(id: MessageId): MessageView | null;
  /** Messages steered into a run that the agent has not read yet, oldest first. */
  pendingSteers(runId: RunId): MessageView[];
  nativeSession(threadId: ThreadId, instanceId: InstanceId): string | null;
  itemByNativeRef(runId: RunId, nativeRef: string): ItemRecord | null;
  openItems(runId: RunId): ItemRecord[];
  /** The thread's subagents, in the order they started. */
  subagentItems(threadId: ThreadId): ItemRecord[];
  /** Runs of the thread holding at least one item of this kind. */
  runsWithItemKind(threadId: ThreadId, kind: ItemView["kind"]): RunId[];
  maxItemSequence(threadId: ThreadId): number;
  ask(id: AskId): AskRecord | null;
  askByNativeRef(runId: RunId, nativeRef: string): AskRecord | null;
  openAsks(runId: RunId): AskRecord[];
  openAskCount(threadId: ThreadId): number;
  /** Every run of the thread, oldest first (rolled-back ones included). */
  runsOf(threadId: ThreadId): RunView[];
  /** The provider's identity for the end of the run's turn, if it reported one. */
  runNativeTurnRef(runId: RunId): string | null;
  checkpoint(id: CheckpointId): CheckpointRecord | null;
  checkpointOfRun(runId: RunId): CheckpointRecord | null;
  baselineCheckpoint(threadId: ThreadId): CheckpointRecord | null;
  checkpointCount(threadId: ThreadId): number;
  pendingCheckpointCount(threadId: ThreadId): number;
  /** The checkpoint the thread's workspace is known to match (latest capture or restore). */
  headCheckpoint(threadId: ThreadId): CheckpointRecord | null;
  /** Threads, archived ones included, bound to this worktree path. */
  threadsUsingWorktree(path: string): ThreadId[];
  attachment(id: AttachmentId): AttachmentRecord | null;
  instance(id: InstanceId): InstanceView | null;
  themes(): ThemeView[];
  /** The module board every thread shows; null is the default board (decision 190). */
  board(): Board | null;
  /** Custom modules made with an agent, by name (decision 319). */
  customModules(): CustomModuleView[];
  customModule(id: CustomModuleId): CustomModuleView | null;
  projectAction(id: ProjectActionId): ProjectActionView | null;
  /** One list in its order: the global actions (null) or one project's own. */
  projectActions(projectId: ProjectId | null): ProjectActionView[];
  instances(): InstanceView[];
  schedule(id: ScheduleId): ScheduleView | null;
  /** Threads (archived ones included, deleted ones not) bound to an instance. */
  threadsOfInstance(id: InstanceId): ThreadId[];
  /** The latest user and assistant messages still in the conversation, oldest first. */
  recentConversation(
    threadId: ThreadId,
    limit: number,
  ): { role: "user" | "assistant"; text: string }[];
}

/** Writes to projection tables. Only reducers call these, and only inside a commit. */
export interface ProjectionWriter {
  putTheme(theme: ThemeView): void;
  putBoard(board: Board): void;
  deleteTheme(id: string): void;
  putCustomModule(module: CustomModuleView): void;
  renameCustomModule(id: CustomModuleId, name: string, at: number): void;
  /** Also deletes the module's own data. */
  deleteCustomModule(id: CustomModuleId): void;
  insertProjectAction(action: ProjectActionView): void;
  updateProjectAction(id: ProjectActionId, patch: Partial<Omit<ProjectActionView, "id">>): void;
  deleteProjectAction(id: ProjectActionId): void;
  insertSchedule(schedule: ScheduleView): void;
  updateSchedule(id: ScheduleId, patch: Partial<Omit<ScheduleView, "id">>): void;
  deleteSchedule(id: ScheduleId): void;
  /** The schedules that send into this thread follow it to its new project. */
  moveThreadSchedules(threadId: ThreadId, projectId: ProjectId): void;
  insertProject(project: ProjectRecord): void;
  updateProject(id: ProjectId, patch: Partial<Omit<ProjectRecord, "id">>): void;
  insertThread(thread: ThreadView): void;
  updateThread(id: ThreadId, patch: Partial<Omit<ThreadView, "id">>): void;
  insertRun(run: RunView): void;
  updateRun(id: RunId, patch: Partial<Omit<RunView, "id">>): void;
  insertMessage(message: MessageView): void;
  updateMessage(id: MessageId, patch: Partial<Omit<MessageView, "id">>): void;
  deleteRun(id: RunId): void;
  setNativeSession(threadId: ThreadId, instanceId: InstanceId, nativeSessionId: string): void;
  insertItem(item: ItemRecord): void;
  updateItem(id: ItemId, patch: Partial<Omit<ItemRecord, "id">>): void;
  insertAsk(ask: AskRecord): void;
  updateAsk(id: AskId, patch: Partial<Omit<AskRecord, "id">>): void;
  setRunNativeTurnRef(runId: RunId, ref: string): void;
  clearNativeSession(threadId: ThreadId, instanceId: InstanceId): void;
  insertCheckpoint(checkpoint: CheckpointRecord): void;
  updateCheckpoint(id: CheckpointId, patch: Partial<Omit<CheckpointRecord, "id">>): void;
  setHeadCheckpoint(threadId: ThreadId, checkpointId: CheckpointId): void;
  markThreadDeleted(threadId: ThreadId, at: number): void;
  linkAttachment(id: AttachmentId, messageId: MessageId): void;
  insertInstance(instance: InstanceView): void;
  updateInstance(id: InstanceId, patch: Partial<Omit<InstanceView, "id">>): void;
  deleteInstance(id: InstanceId): void;
}

export type JobType =
  | "turn-start"
  | "turn-interrupt"
  | "turn-steer"
  | "ask-respond"
  | "mode-apply"
  | "checkpoint-capture"
  | "rollback"
  | "worktree-create"
  | "thread-cleanup"
  | "run-retry-due"
  | "schedule-due"
  | "thread-title";

export interface JobPayloads {
  /** `continuation`: resume the provider's conversation and continue a run whose process was lost. */
  "turn-start": { runId: RunId; continuation?: boolean };
  /** A title for a new thread, asked of its provider (05 rule 20). */
  "thread-title": { threadId: ThreadId; text: string };
  /** A usage-limited run's scheduled retry (05 rule 17); `at` ties it to one schedule. */
  "run-retry-due": { runId: RunId; at: number };
  /** A scheduled task's planned run (M8); `at` ties it to one plan, as for a retry. */
  "schedule-due": { scheduleId: ScheduleId; at: number };
  "turn-interrupt": { runId: RunId; force: boolean };
  "turn-steer": { runId: RunId; messageId: MessageId };
  "ask-respond": { askId: AskId; runId: RunId };
  /** The thread's mode changed while a run was going: hand it to the live session (decision 221). */
  "mode-apply": { threadId: ThreadId };
  "checkpoint-capture": { checkpointId: CheckpointId; threadId: ThreadId };
  /**
   * Rollback (conversation set) or restore files (conversation null): provider first, then files.
   * `runIds` were fixed when the command was decided.
   */
  rollback: {
    threadId: ThreadId;
    /** Null: the conversation only, the files stay as they are (decision 378). */
    checkpointId: CheckpointId | null;
    runIds: RunId[];
    conversation: { toTurnRef: string | null } | null;
    discardLocalChanges: boolean;
  };
  "worktree-create": {
    threadId: ThreadId;
    branch: string;
    baseRef: string | null;
    /** A defaulted worktree: on a project that is not a git repository, use the project folder. */
    orProjectFolder?: boolean;
    /** Not a worktree: a plain folder of this name under the project's root ("No project"). */
    folder?: string;
  };
  "thread-cleanup": {
    threadId: ThreadId;
    instanceId: InstanceId;
    projectRoot: string;
    worktreePath: string | null;
    removeWorktree: boolean;
    force: boolean;
    /** `worktreePath` is a plain folder under `projectRoot`, not a git worktree. */
    folder?: boolean;
  };
}

export interface NewJob<T extends JobType = JobType> {
  id: JobId;
  type: T;
  /** The lane: jobs of one thread run one at a time, in order. */
  threadId: ThreadId | null;
  payload: JobPayloads[T];
  /** Not before this time (a scheduled job); now when absent. */
  runAt?: number;
}

export interface JobRow extends NewJob {
  status: "pending" | "running" | "done" | "failed" | "retired";
  attempts: number;
  nextRunAt: number;
  createdAt: number;
  lastError: string | null;
}

export interface NewEventRecord {
  type: DomainEvent["type"];
  schemaVersion: number;
  occurredAt: number;
  commandId?: CommandId | undefined;
  projectId?: ProjectId | undefined;
  threadId?: ThreadId | undefined;
  runId?: RunId | undefined;
  payload: DomainEvent["payload"];
}

/** Everything a commit touches, inside one database transaction. */
export interface Tx extends ReadModel, ProjectionWriter {
  receipt(commandId: CommandId): CommandResult | null;
  putReceipt(commandId: CommandId, result: CommandResult, at: number): void;
  /** Assigns the next gap-free global sequence. */
  appendEvent(event: NewEventRecord): EventEnvelope;
  insertJob(job: NewJob, at: number): void;
}

export interface EngineDb {
  /** Runs `fn` in a write transaction; any throw rolls everything back. */
  transaction<T>(fn: (tx: Tx) => T): T;
  /** Committed state, read outside a transaction. */
  readonly read: ReadModel;
}

/** Job rows are runner bookkeeping, not domain tables; the runner owns these writes. */
export interface JobStore {
  /** Pending jobs, oldest first. */
  pending(limit: number): JobRow[];
  markRunning(id: JobId, at: number): void;
  markDone(id: JobId, at: number): void;
  markRetry(id: JobId, nextRunAt: number, error: string): void;
  markFailed(id: JobId, error: string): void;
  /** Recovery: running jobs return to pending. Returns how many. */
  resetRunning(): number;
}
