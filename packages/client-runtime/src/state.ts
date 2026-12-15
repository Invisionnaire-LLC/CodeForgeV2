import {
  type AskId,
  type AskView,
  type Board,
  type CheckpointId,
  type CheckpointView,
  type CommandId,
  type CustomModuleView,
  DomainEvent,
  type EventEnvelope,
  type HistoryPage,
  type InstanceView,
  type ItemId,
  type ItemView,
  type MessageView,
  type ProjectActionId,
  type ProjectActionView,
  type ProjectId,
  type ProjectView,
  type RunId,
  type RunView,
  type ScheduleId,
  type ScheduleView,
  type ServerInfo,
  type ShellSnapshot,
  type ThemeView,
  type ThreadId,
  type ThreadSnapshot,
  type ThreadView,
  type WireError,
} from "@codeforge/contracts";

/** Pure state transitions for the stores. Applying a sequence twice changes nothing. */

export interface ShellState {
  loaded: boolean;
  sequence: number;
  server: ServerInfo | null;
  projects: Readonly<Record<ProjectId, ProjectView>>;
  threads: Readonly<Record<ThreadId, ThreadView>>;
  instances: readonly InstanceView[];
  /** Project actions, global and per project, each list in its own order (03). */
  actions: Readonly<Record<ProjectActionId, ProjectActionView>>;
  /** Installed themes (10); which one is in use is this client's choice. */
  themes: readonly ThemeView[];
  /** Scheduled tasks (M8), oldest first. */
  schedules: Readonly<Record<ScheduleId, ScheduleView>>;
  /** The module board every thread shows; null is the default board (decision 190). */
  board: Board | null;
  /** Custom modules made with an agent, by name (decision 319). */
  modules: readonly CustomModuleView[];
}

const byName = (modules: readonly CustomModuleView[]) =>
  [...modules].sort((a, b) => a.name.localeCompare(b.name));

export const emptyShell: ShellState = {
  loaded: false,
  sequence: 0,
  server: null,
  projects: {},
  threads: {},
  instances: [],
  actions: {},
  themes: [],
  schedules: {},
  board: null,
  modules: [],
};

export function shellFromSnapshot(snapshot: ShellSnapshot, sequence: number): ShellState {
  return {
    loaded: true,
    sequence,
    server: snapshot.server,
    projects: Object.fromEntries(snapshot.projects.map((p) => [p.id, p])),
    threads: Object.fromEntries(snapshot.threads.map((t) => [t.id, t])),
    instances: snapshot.instances,
    actions: Object.fromEntries(snapshot.actions.map((a) => [a.id, a])),
    themes: snapshot.themes,
    schedules: Object.fromEntries(snapshot.schedules.map((s) => [s.id, s])),
    board: snapshot.board,
    modules: byName(snapshot.modules),
  };
}

function decode(envelope: EventEnvelope): DomainEvent | null {
  const parsed = DomainEvent.safeParse({ type: envelope.type, payload: envelope.payload });
  // An event type from a newer server is skipped, never fatal.
  return parsed.success ? parsed.data : null;
}

export function applyShellEvents(state: ShellState, events: readonly EventEnvelope[]): ShellState {
  let next = state;
  for (const envelope of events) {
    if (envelope.sequence <= next.sequence) continue;
    next = { ...next, sequence: envelope.sequence };
    const event = decode(envelope);
    if (!event) continue;
    switch (event.type) {
      case "project.created":
        next = {
          ...next,
          projects: { ...next.projects, [event.payload.project.id]: event.payload.project },
        };
        break;
      case "board.changed":
        next = { ...next, board: event.payload.board };
        break;
      case "module.saved": {
        const { module } = event.payload;
        next = {
          ...next,
          modules: byName([...next.modules.filter((m) => m.id !== module.id), module]),
        };
        break;
      }
      case "module.renamed": {
        const { moduleId, name, at } = event.payload;
        next = {
          ...next,
          modules: byName(
            next.modules.map((m) => (m.id === moduleId ? { ...m, name, updatedAt: at } : m)),
          ),
        };
        break;
      }
      case "module.removed":
        next = { ...next, modules: next.modules.filter((m) => m.id !== event.payload.moduleId) };
        break;
      case "theme.installed":
        next = {
          ...next,
          themes: [
            ...next.themes.filter((t) => t.id !== event.payload.theme.id),
            event.payload.theme,
          ].sort((a, b) => a.name.localeCompare(b.name)),
        };
        break;
      case "theme.uninstalled":
        next = { ...next, themes: next.themes.filter((t) => t.id !== event.payload.themeId) };
        break;
      case "schedule.created":
        next = {
          ...next,
          schedules: { ...next.schedules, [event.payload.schedule.id]: event.payload.schedule },
        };
        break;
      case "schedule.updated":
      case "schedule.fired": {
        const id = event.payload.scheduleId;
        const schedule = next.schedules[id];
        if (!schedule) break;
        const patch =
          event.type === "schedule.updated"
            ? event.payload.patch
            : {
                lastRunAt: event.payload.at,
                lastThreadId: event.payload.threadId ?? schedule.lastThreadId,
                lastError: event.payload.error,
                nextRunAt: event.payload.nextRunAt,
                enabled: event.payload.enabled,
              };
        next = { ...next, schedules: { ...next.schedules, [id]: { ...schedule, ...patch } } };
        break;
      }
      case "schedule.deleted": {
        const { [event.payload.scheduleId]: _gone, ...schedules } = next.schedules;
        next = { ...next, schedules };
        break;
      }
      case "projectAction.created":
        next = {
          ...next,
          actions: { ...next.actions, [event.payload.action.id]: event.payload.action },
        };
        break;
      case "projectAction.updated": {
        const action = next.actions[event.payload.actionId];
        if (action) {
          next = {
            ...next,
            actions: { ...next.actions, [action.id]: { ...action, ...event.payload.patch } },
          };
        }
        break;
      }
      case "projectAction.reordered": {
        const actions = { ...next.actions };
        event.payload.orderedActionIds.forEach((id, index) => {
          const action = actions[id];
          if (action) actions[id] = { ...action, sortOrder: index + 1 };
        });
        next = { ...next, actions };
        break;
      }
      case "projectAction.deleted": {
        const { [event.payload.actionId]: _gone, ...actions } = next.actions;
        next = { ...next, actions };
        break;
      }
      case "project.relocated": {
        const project = next.projects[event.payload.projectId];
        if (project) {
          next = {
            ...next,
            projects: {
              ...next.projects,
              [project.id]: { ...project, rootPath: event.payload.rootPath },
            },
          };
        }
        break;
      }
      case "project.renamed": {
        const project = next.projects[event.payload.projectId];
        if (project) {
          next = {
            ...next,
            projects: {
              ...next.projects,
              [project.id]: { ...project, name: event.payload.name },
            },
          };
        }
        break;
      }
      case "project.defaultInstanceChanged": {
        const project = next.projects[event.payload.projectId];
        if (project) {
          next = {
            ...next,
            projects: {
              ...next.projects,
              [project.id]: { ...project, defaultInstanceId: event.payload.instanceId },
            },
          };
        }
        break;
      }
      case "project.threadDefaultsChanged": {
        const project = next.projects[event.payload.projectId];
        if (project) {
          next = {
            ...next,
            projects: {
              ...next.projects,
              [project.id]: {
                ...project,
                defaultInstanceId: event.payload.instanceId,
                threadDefaults: event.payload.threadDefaults,
              },
            },
          };
        }
        break;
      }
      case "project.boardChanged": {
        const project = next.projects[event.payload.projectId];
        if (project) {
          next = {
            ...next,
            projects: {
              ...next.projects,
              [project.id]: { ...project, board: event.payload.board },
            },
          };
        }
        break;
      }
      case "project.removed": {
        const { [event.payload.projectId]: _removed, ...projects } = next.projects;
        const threads = Object.fromEntries(
          Object.entries(next.threads).filter(([, t]) => t.projectId !== event.payload.projectId),
        );
        const schedules = Object.fromEntries(
          Object.entries(next.schedules).filter(([, s]) => s.projectId !== event.payload.projectId),
        );
        next = { ...next, projects, threads, schedules };
        break;
      }
      case "thread.created":
        next = {
          ...next,
          threads: { ...next.threads, [event.payload.thread.id]: event.payload.thread },
        };
        break;
      case "thread.archived":
      case "thread.deleted": {
        const { [event.payload.threadId]: _archived, ...threads } = next.threads;
        next = { ...next, threads };
        break;
      }
      case "thread.projectChanged": {
        const { threadId, projectId, worktree, handoff } = event.payload;
        const thread = next.threads[threadId];
        // Its schedules went with it.
        const schedules = Object.fromEntries(
          Object.entries(next.schedules).map(([id, s]) => [
            id,
            s.threadId === threadId ? { ...s, projectId } : s,
          ]),
        );
        next = {
          ...next,
          schedules,
          threads: thread
            ? {
                ...next.threads,
                [threadId]: {
                  ...thread,
                  projectId,
                  worktree,
                  ...(handoff ? { handoffPending: true, context: null } : {}),
                },
              }
            : next.threads,
        };
        break;
      }
      case "thread.worktreeUpdated":
      case "thread.modelChanged":
      case "thread.runtimeModeChanged":
      case "thread.instanceChanged":
      case "thread.handoffDone":
      case "thread.previewChanged":
      case "thread.contextUpdated": {
        const thread = next.threads[event.payload.threadId];
        if (!thread) break;
        next = {
          ...next,
          threads: { ...next.threads, [thread.id]: { ...thread, ...threadPatch(event) } },
        };
        break;
      }
      case "instance.added":
        next = {
          ...next,
          instances: [
            ...next.instances.filter((i) => i.id !== event.payload.instance.id),
            event.payload.instance,
          ].sort((a, b) => a.sortOrder - b.sortOrder),
        };
        break;
      case "instance.removed":
        next = {
          ...next,
          instances: next.instances.filter((i) => i.id !== event.payload.instanceId),
        };
        break;
      case "instance.updated":
      case "instance.authChanged":
      case "instance.catalogChanged":
      case "instance.connectorsChanged":
      case "instance.connectorsOffChanged":
      case "instance.limitsUpdated":
      case "instance.healthChanged": {
        const { instanceId, ...rest } = event.payload;
        const patch = Object.fromEntries(
          Object.entries(rest).filter(
            ([k, v]) => v !== undefined && !(k === "detail" && v === null),
          ),
        ) as Partial<InstanceView>;
        next = {
          ...next,
          instances: next.instances.map((i) => (i.id === instanceId ? { ...i, ...patch } : i)),
        };
        break;
      }
      case "instance.localMcpChanged":
      case "instance.localMcpOnChanged": {
        const { instanceId } = event.payload;
        const patch: Partial<InstanceView> =
          event.type === "instance.localMcpChanged"
            ? { localMcp: event.payload.servers }
            : { localMcpOn: event.payload.on };
        next = {
          ...next,
          instances: next.instances.map((i) => (i.id === instanceId ? { ...i, ...patch } : i)),
        };
        break;
      }
      case "thread.renamed":
      case "thread.statusChanged":
      case "thread.read":
      case "thread.pinned":
      case "thread.settled":
      case "thread.queuePaused":
      case "thread.queueResumed": {
        const thread = next.threads[event.payload.threadId];
        if (!thread) break;
        const patch: Partial<ThreadView> =
          event.type === "thread.renamed"
            ? {
                title: event.payload.title,
                titleSource: event.payload.source ?? "user",
              }
            : event.type === "thread.statusChanged"
              ? {
                  status: event.payload.status,
                  lastActivityAt: event.payload.lastActivityAt,
                  // The event's own time: the same value the server stored.
                  ...(event.payload.attention ? { attentionAt: envelope.occurredAt } : {}),
                }
              : event.type === "thread.read"
                ? { lastReadAt: event.payload.at }
                : event.type === "thread.pinned"
                  ? { pinned: event.payload.pinned }
                  : event.type === "thread.settled"
                    ? { settledAt: event.payload.settledAt }
                    : { queuePaused: event.type === "thread.queuePaused" };
        next = { ...next, threads: { ...next.threads, [thread.id]: { ...thread, ...patch } } };
        break;
      }
      default:
        break;
    }
  }
  return next;
}

type ThreadPatchEvent = Extract<
  DomainEvent,
  {
    type:
      | "thread.worktreeUpdated"
      | "thread.modelChanged"
      | "thread.runtimeModeChanged"
      | "thread.instanceChanged"
      | "thread.handoffDone"
      | "thread.previewChanged"
      | "thread.contextUpdated";
  }
>;

/** The thread fields an event changes (shared by the shell list and the open thread). */
function threadPatch(event: ThreadPatchEvent): Partial<ThreadView> {
  switch (event.type) {
    case "thread.worktreeUpdated":
      return { worktree: event.payload.worktree };
    case "thread.modelChanged":
      return { modelSelection: event.payload.modelSelection };
    case "thread.runtimeModeChanged":
      return { runtimeMode: event.payload.runtimeMode };
    case "thread.instanceChanged":
      return {
        instanceId: event.payload.instanceId,
        modelSelection: event.payload.modelSelection,
        handoffPending: event.payload.handoff,
        ...(event.payload.handoff ? { context: null } : {}),
      };
    case "thread.handoffDone":
      return { handoffPending: false };
    case "thread.previewChanged":
      return { previewUrl: event.payload.url };
    case "thread.contextUpdated":
      return { context: event.payload.context };
  }
}

export interface PendingSend {
  commandId: CommandId;
  text: string;
  createdAt: number;
  error: WireError | null;
}

export interface ThreadState {
  status: "loading" | "ready" | "missing";
  sequence: number;
  thread: ThreadView | null;
  runs: Readonly<Record<RunId, RunView>>;
  messages: Readonly<Record<string, MessageView>>;
  items: Readonly<Record<ItemId, ItemView>>;
  asks: Readonly<Record<AskId, AskView>>;
  checkpoints: Readonly<Record<CheckpointId, CheckpointView>>;
  /** Bumped whenever the workspace may have changed (a checkpoint or a restore): views refetch. */
  workspaceVersion: number;
  /** Streamed text ahead of the last persisted update, per item. */
  liveText: Readonly<Record<ItemId, string>>;
  hasOlder: boolean;
  /** Sent messages the server has not confirmed yet, shown immediately. */
  pendingSends: readonly PendingSend[];
  /** Text of queued messages that were cancelled, for the composer to take back. */
  returnedText: readonly { runId: string; text: string }[];
  /** Older history pages are loading. */
  loadingOlder: boolean;
}

export const emptyThread: ThreadState = {
  status: "loading",
  sequence: 0,
  thread: null,
  runs: {},
  messages: {},
  items: {},
  asks: {},
  checkpoints: {},
  workspaceVersion: 0,
  liveText: {},
  hasOlder: false,
  pendingSends: [],
  returnedText: [],
  loadingOlder: false,
};

export function threadFromSnapshot(
  previous: ThreadState,
  snapshot: ThreadSnapshot,
  sequence: number,
): ThreadState {
  return {
    status: "ready",
    sequence,
    thread: snapshot.thread,
    runs: Object.fromEntries(snapshot.runs.map((r) => [r.id, r])),
    messages: Object.fromEntries(snapshot.messages.map((m) => [m.id, m])),
    items: Object.fromEntries(snapshot.items.map((i) => [i.id, i])),
    asks: Object.fromEntries(snapshot.asks.map((a) => [a.id, a])),
    checkpoints: Object.fromEntries(snapshot.checkpoints.map((c) => [c.id, c])),
    workspaceVersion: previous.workspaceVersion + 1,
    liveText: {},
    hasOlder: snapshot.hasOlder,
    pendingSends: previous.pendingSends,
    returnedText: previous.returnedText,
    loadingOlder: false,
  };
}

/** Merges an older history page; rows already known are kept (live state is newer). */
export function mergeHistory(state: ThreadState, page: HistoryPage): ThreadState {
  const keep = <T extends { id: string }>(
    known: Readonly<Record<string, T>>,
    rows: readonly T[],
  ) => {
    const out: Record<string, T> = { ...known };
    for (const row of rows) if (!(row.id in out)) out[row.id] = row;
    return out;
  };
  return {
    ...state,
    runs: keep(state.runs, page.runs),
    messages: keep(state.messages, page.messages),
    items: keep(state.items, page.items) as ThreadState["items"],
    asks: keep(state.asks, page.asks) as ThreadState["asks"],
    hasOlder: page.hasMore,
    loadingOlder: false,
  };
}

function textOf(payload: ItemView["payload"]): string {
  return typeof payload.text === "string" ? payload.text : "";
}

/** A persisted update replaces live text unless the live text is already further along. */
function settleLive(state: ThreadState, item: ItemView): ThreadState["liveText"] {
  const live = state.liveText[item.id];
  if (live === undefined || live.length > textOf(item.payload).length) return state.liveText;
  const { [item.id]: _settled, ...rest } = state.liveText;
  return rest;
}

const ASK_STATUS = {
  "ask.resolved": "answered",
  "ask.declined": "declined",
  "ask.withdrawn": "withdrawn",
  "ask.dismissed": "dismissed",
} as const;

type RunEvent = Extract<
  DomainEvent,
  {
    type:
      | "run.retried"
      | "run.retryScheduled"
      | "run.retryUnscheduled"
      | "run.recovering"
      | "run.attemptStarted"
      | "run.started"
      | "run.startupChanged"
      | "run.waiting"
      | "run.resumed"
      | "run.stopRequested"
      | "run.completed"
      | "run.failed"
      | "run.interrupted";
  }
>;

function runPatch(event: RunEvent): Partial<RunView> {
  switch (event.type) {
    case "run.retried":
      return {
        status: "queued",
        endedAt: null,
        failure: null,
        stopRequestedAt: null,
        recoveries: 0,
        retryAt: null,
      };
    case "run.retryScheduled":
      return { retryAt: event.payload.at };
    case "run.retryUnscheduled":
      return { retryAt: null };
    case "run.recovering":
      return { status: "queued", recoveries: event.payload.recoveries };
    case "run.attemptStarted":
      return { status: "starting", attempt: event.payload.attempt, startup: null };
    case "run.started":
      return { status: "running", startedAt: event.payload.startedAt };
    case "run.startupChanged":
      return { startup: event.payload.startup };
    case "run.waiting":
      return { status: "waiting" };
    case "run.resumed":
      return { status: "running" };
    case "run.stopRequested":
      return { stopRequestedAt: event.payload.requestedAt };
    case "run.completed":
    case "run.failed":
    case "run.interrupted":
      return {
        status:
          event.type === "run.completed"
            ? "completed"
            : event.type === "run.failed"
              ? "failed"
              : "interrupted",
        endedAt: event.payload.endedAt,
        failure: event.payload.failure,
      };
  }
}

export function applyThreadEvents(
  state: ThreadState,
  events: readonly EventEnvelope[],
): ThreadState {
  let next = state;
  for (const envelope of events) {
    if (envelope.sequence <= next.sequence) continue;
    next = { ...next, sequence: envelope.sequence };
    const event = decode(envelope);
    if (!event) continue;
    switch (event.type) {
      case "thread.deleted":
        next = { ...next, status: "missing" };
        break;
      case "thread.projectChanged":
        if (!next.thread) break;
        next = {
          ...next,
          thread: {
            ...next.thread,
            projectId: event.payload.projectId,
            worktree: event.payload.worktree,
            ...(event.payload.handoff ? { handoffPending: true, context: null } : {}),
          },
        };
        break;
      case "thread.worktreeUpdated":
      case "thread.modelChanged":
      case "thread.runtimeModeChanged":
      case "thread.instanceChanged":
      case "thread.handoffDone":
      case "thread.previewChanged":
      case "thread.contextUpdated":
        if (!next.thread) break;
        next = { ...next, thread: { ...next.thread, ...threadPatch(event) } };
        break;
      case "checkpoint.pending": {
        const { checkpoint } = event.payload;
        const run = checkpoint.runId ? next.runs[checkpoint.runId] : undefined;
        next = {
          ...next,
          checkpoints: { ...next.checkpoints, [checkpoint.id]: checkpoint },
          runs: run
            ? { ...next.runs, [run.id]: { ...run, checkpointState: "pending" } }
            : next.runs,
        };
        break;
      }
      case "checkpoint.captured":
      case "checkpoint.failed": {
        const known = next.checkpoints[event.payload.checkpointId];
        const captured = event.type === "checkpoint.captured";
        const unavailable = event.type === "checkpoint.failed" && event.payload.unavailable;
        const run = event.payload.runId ? next.runs[event.payload.runId] : undefined;
        next = {
          ...next,
          workspaceVersion: next.workspaceVersion + 1,
          checkpoints: known
            ? {
                ...next.checkpoints,
                [known.id]: {
                  ...known,
                  status: captured ? "captured" : unavailable ? "unavailable" : "failed",
                  skipped: captured ? event.payload.skipped : known.skipped,
                  error: event.type === "checkpoint.failed" ? event.payload.error : null,
                },
              }
            : next.checkpoints,
          runs: run
            ? {
                ...next.runs,
                [run.id]: {
                  ...run,
                  checkpointState: captured ? "captured" : unavailable ? "none" : "failed",
                },
              }
            : next.runs,
        };
        break;
      }
      case "checkpoint.restored":
        next = { ...next, workspaceVersion: next.workspaceVersion + 1 };
        break;
      case "run.rolledBack": {
        const runs = { ...next.runs };
        for (const id of event.payload.runIds) {
          const run = runs[id];
          if (run) runs[id] = { ...run, rolledBackAt: event.payload.rolledBackAt };
        }
        next = { ...next, runs };
        break;
      }
      case "thread.queuePaused":
      case "thread.queueResumed":
        if (!next.thread) break;
        next = {
          ...next,
          thread: { ...next.thread, queuePaused: event.type === "thread.queuePaused" },
        };
        break;
      case "run.dequeued": {
        const { [event.payload.runId]: _gone, ...runs } = next.runs;
        const messages = { ...next.messages };
        if (event.payload.messageId) delete messages[event.payload.messageId];
        next = {
          ...next,
          runs,
          messages,
          // A steered message went into the running turn, so the composer does not take it back.
          returnedText: event.payload.steered
            ? next.returnedText
            : [...next.returnedText, { runId: event.payload.runId, text: event.payload.text }],
        };
        break;
      }
      case "message.steered": {
        const { message } = event.payload;
        next = {
          ...next,
          messages: { ...next.messages, [message.id]: message },
          pendingSends: next.pendingSends.filter((p) => p.commandId !== envelope.commandId),
        };
        break;
      }
      case "thread.renamed":
      case "thread.statusChanged":
      case "thread.archived":
        if (!next.thread) break;
        next = {
          ...next,
          thread: {
            ...next.thread,
            ...(event.type === "thread.renamed" ? { title: event.payload.title } : {}),
            ...(event.type === "thread.statusChanged"
              ? { status: event.payload.status, lastActivityAt: event.payload.lastActivityAt }
              : {}),
            ...(event.type === "thread.archived" ? { archivedAt: event.payload.archivedAt } : {}),
          },
        };
        break;
      case "run.queued": {
        const { run, message } = event.payload;
        next = {
          ...next,
          runs: { ...next.runs, [run.id]: run },
          messages: message ? { ...next.messages, [message.id]: message } : next.messages,
          pendingSends: next.pendingSends.filter((p) => p.commandId !== envelope.commandId),
        };
        break;
      }
      case "run.retried":
      case "run.retryScheduled":
      case "run.retryUnscheduled":
      case "run.recovering":
      case "run.attemptStarted":
      case "run.started":
      case "run.startupChanged":
      case "run.waiting":
      case "run.resumed":
      case "run.stopRequested":
      case "run.completed":
      case "run.failed":
      case "run.interrupted": {
        const run = next.runs[event.payload.runId];
        if (!run) break;
        next = { ...next, runs: { ...next.runs, [run.id]: { ...run, ...runPatch(event) } } };
        break;
      }
      case "ask.opened":
        next = { ...next, asks: { ...next.asks, [event.payload.ask.id]: event.payload.ask } };
        break;
      case "ask.resolved":
      case "ask.declined":
      case "ask.withdrawn":
      case "ask.dismissed": {
        const ask = next.asks[event.payload.askId];
        if (!ask) break;
        const status = ASK_STATUS[event.type];
        next = {
          ...next,
          asks: {
            ...next.asks,
            [ask.id]: {
              ...ask,
              status,
              answer: event.payload.answer,
              resolvedAt: event.payload.resolvedAt,
            },
          },
        };
        break;
      }
      case "item.opened":
        next = { ...next, items: { ...next.items, [event.payload.item.id]: event.payload.item } };
        break;
      case "item.updated":
      case "item.closed": {
        const item = next.items[event.payload.itemId];
        if (!item) break;
        const updated: ItemView = {
          ...item,
          status: event.payload.status,
          payload: event.payload.payload,
          ...(event.type === "item.closed" ? { endedAt: event.payload.endedAt } : {}),
        };
        next = {
          ...next,
          items: { ...next.items, [item.id]: updated },
          liveText: settleLive(next, updated),
        };
        break;
      }
      default:
        break;
    }
  }
  return next;
}

/**
 * Item text only ever grows, so a live chunk at `offset` extends whatever prefix is known. A chunk
 * beyond the known end (a gap) is skipped; the next persisted update fills it in.
 */
export function applyLiveText(
  state: ThreadState,
  itemId: ItemId,
  offset: number,
  text: string,
): ThreadState {
  const item = state.items[itemId];
  const known = state.liveText[itemId] ?? (item ? textOf(item.payload) : "");
  if (offset > known.length) return state;
  const merged = known.slice(0, offset) + text;
  if (merged.length <= known.length) return state;
  return { ...state, liveText: { ...state.liveText, [itemId]: merged } };
}

/** The text to show for an item: live text when it is ahead of the persisted payload. */
export function itemText(state: ThreadState, itemId: ItemId): string {
  const item = state.items[itemId];
  const persisted = item ? textOf(item.payload) : "";
  const live = state.liveText[itemId];
  return live !== undefined && live.length > persisted.length ? live : persisted;
}
