import type {
  AskId,
  AttachmentId,
  AttachmentRef,
  CommandPayload,
  InstanceId,
  MessageView,
  RunId,
  RunView,
} from "@codeforge/contracts";
import { isSlashCommand } from "@codeforge/contracts";
import type { AdapterEvent, TurnFailure } from "../adapter.ts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { NewJob, ReadModel } from "../ports.ts";
import { decideWorkspaceJobFailed } from "./checkpoint.ts";
import { mergeLimits } from "./instance.ts";
import {
  ACTIVE_RUN,
  type BatchState,
  checkpointCapture,
  emptyBatch,
  nextRunJobs,
  noticeEvent,
  settleRun,
  TERMINAL_ITEM,
  TERMINAL_RUN,
  type TrackedItem,
  turnStartJob,
} from "./settle.ts";

const WORKSPACE_JOBS = new Set([
  "checkpoint-capture",
  "rollback",
  "worktree-create",
  "thread-cleanup",
]);

/** How many times a lost run is continued before it fails (S20b, S21). */
export const RECOVERY_CAP = 2;

/**
 * A title from the first message, until a better one is generated: its first meaningful line,
 * without markdown, cut at a word near 60 characters. Null when nothing usable is left.
 */
function titleFromMessage(text: string): string | null {
  const line =
    text
      .split("\n")
      .map((l) =>
        l
          .replace(/^\s*(?:[#>*-]+|\d+\.)\s*/, "")
          .replace(/[`*_~]/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      )
      .find((l) => l.length > 0 && !l.startsWith("/")) ?? "";
  if (!line) return null;
  if (line.length <= 60) return line;
  const cut = line.slice(0, 60);
  const space = cut.lastIndexOf(" ");
  return `${(space >= 20 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** A generated title, applied only while the title is still the automatic one (03). */
export function decideAutoTitle(
  payload: Extract<InternalCommand, { type: "thread.autoTitle" }>["payload"],
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (thread?.titleSource !== "auto") return { kind: "drop", reason: "title is the user's" };
  const title = payload.title.trim();
  if (!title || title === thread.title) return { kind: "drop", reason: "no change" };
  return accept([
    {
      event: { type: "thread.renamed", payload: { threadId: thread.id, title, source: "auto" } },
      projectId: thread.projectId,
      threadId: thread.id,
    },
  ]);
}

/**
 * The provider could not find the run's stored conversation and started a new one: forget the old
 * reference and say so in the timeline (05 rule 15). The turn itself carries a summary.
 */
export function decideConversationLost(
  payload: Extract<InternalCommand, { type: "run.conversationLost" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  const thread = run ? read.thread(run.threadId) : null;
  if (!run || !thread) return { kind: "drop", reason: "run gone" };
  return accept([
    {
      event: {
        type: "session.updated",
        payload: { threadId: thread.id, instanceId: thread.instanceId, nativeSessionId: null },
      },
      threadId: thread.id,
    },
    noticeEvent(run, ctx, read.maxItemSequence(thread.id) + 1, {
      level: "warning",
      code: "conversation_lost",
      textKey: "notice.conversationLost",
    }),
  ]);
}

/** A message's attachments: uploaded first, each used once, of a kind the account takes (S18). */
function takeAttachments(
  ids: readonly AttachmentId[],
  instanceId: InstanceId,
  read: ReadModel,
): { attachments: AttachmentRef[] } | ReturnType<typeof reject> {
  const accepts = read.instance(instanceId)?.capabilities.attachments ?? {
    images: false,
    files: false,
  };
  const attachments: AttachmentRef[] = [];
  for (const id of new Set(ids)) {
    const a = read.attachment(id);
    if (!a || a.messageId !== null)
      return reject("not_found", "An attachment is missing; add it again.");
    if (a.kind === "image" ? !accepts.images : !accepts.files) {
      return reject(
        "attachment_type_unsupported",
        a.kind === "image" ? "This account cannot take images." : "This account cannot take files.",
      );
    }
    attachments.push({ id: a.id, name: a.name, mime: a.mime, size: a.size, kind: a.kind });
  }
  return { attachments };
}

export function decideRunSend(
  payload: CommandPayload<"run.send">,
  read: ReadModel,
  ctx: DecideContext,
  /** Who sent it: the user, or a scheduled task (M8). */
  author: "user" | "scheduled" = "user",
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const project = read.project(thread.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  const instance = ctx.instances.get(thread.instanceId);
  if (!instance?.enabled || !instance.available) {
    return reject("instance_disabled", "This thread's provider is not available.");
  }
  const files = takeAttachments(payload.attachmentIds, thread.instanceId, read);
  if ("kind" in files) return files;
  const { attachments } = files;

  const runId = ctx.newId("run");
  const messageId = ctx.newId("message");
  const run: RunView = {
    id: runId,
    threadId: thread.id,
    ordinal: read.maxRunOrdinal(thread.id) + 1,
    author,
    userMessageId: messageId,
    status: "queued",
    attempt: 0,
    startedAt: null,
    endedAt: null,
    failure: null,
    stopRequestedAt: null,
    recoveries: 0,
    checkpointState: "none",
    rolledBackAt: null,
    retryAt: null,
    startup: null,
    createdAt: ctx.now,
  };
  const scope = { projectId: thread.projectId, threadId: thread.id };
  const events: NewEvent[] = [
    {
      event: {
        type: "run.queued",
        payload: {
          run,
          message: {
            id: messageId,
            threadId: thread.id,
            runId,
            role: "user",
            text: payload.text,
            steer: null,
            attachments,
            createdAt: ctx.now,
          },
        },
      },
      ...scope,
      runId,
    },
  ];
  const jobs: NewJob[] = [];
  // A new message resumes a paused queue (04): the earliest queued run starts first.
  if (thread.queuePaused) {
    events.push({
      event: { type: "thread.queueResumed", payload: { threadId: thread.id } },
      ...scope,
    });
  }
  // The user's message brings a settled thread back to the main list; a scheduled run leaves it
  // where the user put it (decision 214).
  if (thread.settledAt !== null && author === "user") {
    events.push({
      event: { type: "thread.settled", payload: { threadId: thread.id, settledAt: null } },
      ...scope,
    });
  }
  // The first message names the thread at once; a generated title may follow, off the thread's
  // lane so it never holds up a run (03, S10).
  const title = thread.titleSource === "default" ? titleFromMessage(payload.text) : null;
  if (title) {
    events.push({
      event: { type: "thread.renamed", payload: { threadId: thread.id, title, source: "auto" } },
      ...scope,
    });
    jobs.push({
      id: ctx.newId("job"),
      type: "thread-title",
      threadId: null,
      payload: { threadId: thread.id, text: payload.text.slice(0, 4000) },
    });
  }
  // The baseline: the workspace before any agent edit, captured ahead of the first turn (07).
  if (read.checkpointCount(thread.id) === 0) {
    const baseline = checkpointCapture(thread.id, null, ctx);
    events.push(baseline.event);
    jobs.push(baseline.job);
  }
  if (!read.activeRun(thread.id)) {
    const earliest = read.nextQueuedRun(thread.id);
    jobs.push(turnStartJob(thread.id, earliest?.id ?? runId, ctx));
  }
  return accept(events, jobs, [runId, messageId]);
}

/** The turn-start job is beginning an attempt: queued → starting. */
export function decideRunBegin(
  payload: Extract<InternalCommand, { type: "run.begin" }>["payload"],
  read: ReadModel,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return reject("not_found", "No such run.");
  if (run.status !== "queued") return { kind: "drop", reason: `run is ${run.status}` };
  // One active run per thread: a run that lost the race waits for the next settle.
  const active = read.activeRun(run.threadId);
  if (active && active.id !== run.id) return { kind: "drop", reason: "another run is active" };
  return accept([
    {
      event: {
        type: "run.attemptStarted",
        payload: { runId: run.id, threadId: run.threadId, attempt: run.attempt + 1 },
      },
      threadId: run.threadId,
      runId: run.id,
    },
  ]);
}

/**
 * Stop. A run that has not started ends at once. A live run records the stop (so it ends
 * interrupted whatever the provider says next), pauses the queue behind it, and a job asks the
 * provider to cancel. Force stop is offered only after a stop went unacknowledged.
 */
export function decideRunInterrupt(
  payload: CommandPayload<"run.interrupt">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run || run.threadId !== payload.threadId) return reject("not_found", "No such run.");
  // Already over: accepted with no events, never an error (14).
  if (TERMINAL_RUN.has(run.status)) return accept([]);
  const scope = { threadId: run.threadId, runId: run.id };
  const interruptJob = (force: boolean): NewJob => ({
    id: ctx.newId("job"),
    type: "turn-interrupt",
    threadId: run.threadId,
    payload: { runId: run.id, force },
  });
  if (run.stopRequestedAt !== null) {
    return payload.force ? accept([], [interruptJob(true)]) : accept([]);
  }
  const stopped: NewEvent = {
    event: {
      type: "run.stopRequested",
      payload: { ...scope, force: payload.force, requestedAt: ctx.now },
    },
    ...scope,
  };
  if (run.status === "queued") {
    const settled = settleRun({ ...run, stopRequestedAt: ctx.now }, "completed", null, read, ctx);
    return accept([stopped, ...settled.events]);
  }
  const events = [stopped];
  const thread = read.thread(run.threadId);
  if (thread && !thread.queuePaused && read.nextQueuedRun(run.threadId)) {
    events.push({
      event: { type: "thread.queuePaused", payload: { threadId: run.threadId, reason: "stop" } },
      threadId: run.threadId,
    });
  }
  return accept(events, [interruptJob(false)]);
}

/**
 * Steer: a message delivered into the live turn, for providers that declare it. It stays pending
 * until the provider confirms the agent read it. A steer racing a Stop becomes a queued message.
 */
export function decideRunSteer(
  payload: CommandPayload<"run.steer">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run || run.threadId !== payload.threadId) return reject("not_found", "No such run.");
  const thread = read.thread(run.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (!ctx.instances.get(thread.instanceId)?.steer) {
    return reject("capability_unsupported", "This provider cannot take messages mid-turn.");
  }
  if (!ACTIVE_RUN.has(run.status) || run.stopRequestedAt !== null || isSlashCommand(payload.text)) {
    return decideRunSend(
      { threadId: run.threadId, text: payload.text, attachmentIds: payload.attachmentIds },
      read,
      ctx,
    );
  }
  const files = takeAttachments(payload.attachmentIds, thread.instanceId, read);
  if ("kind" in files) return files;
  const messageId = ctx.newId("message");
  const steer = steerInto(run, { id: messageId, text: payload.text, ...files }, ctx);
  return accept([steer.event], [steer.job], [messageId]);
}

/** The message as a pending steer of the active run, and the job that delivers it. */
function steerInto(
  run: RunView,
  message: Pick<MessageView, "id" | "text" | "attachments">,
  ctx: DecideContext,
): { event: NewEvent; job: NewJob } {
  const { id, text, attachments } = message;
  const scope = { threadId: run.threadId, runId: run.id };
  return {
    event: {
      event: {
        type: "message.steered",
        payload: {
          ...scope,
          message: {
            id,
            ...scope,
            role: "user",
            text,
            steer: "pending",
            attachments,
            createdAt: ctx.now,
          },
          state: "pending",
        },
      },
      ...scope,
    },
    job: {
      id: ctx.newId("job"),
      type: "turn-steer",
      threadId: run.threadId,
      payload: { runId: run.id, messageId: id },
    },
  };
}

/** A queued message leaves the queue and goes into the running turn, as a steer would. */
export function decideRunSteerQueued(
  payload: CommandPayload<"run.steerQueued">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const queued = read.run(payload.runId);
  if (!queued) return reject("not_found", "No such run.");
  const message = queued.userMessageId ? read.message(queued.userMessageId) : null;
  if (queued.status !== "queued" || queued.attempt > 0 || !message) {
    return reject("run_not_queued", "That message already started.");
  }
  const thread = read.thread(queued.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (!ctx.instances.get(thread.instanceId)?.steer || isSlashCommand(message.text)) {
    return reject("capability_unsupported", "This message cannot be sent mid-turn.");
  }
  const active = read.activeRun(thread.id);
  if (!active || active.stopRequestedAt !== null) {
    return reject("run_not_active", "Nothing is running to steer.");
  }
  const steer = steerInto(active, message, ctx);
  return accept(
    [
      {
        event: {
          type: "run.dequeued",
          payload: {
            runId: queued.id,
            threadId: thread.id,
            messageId: message.id,
            text: message.text,
            steered: true,
          },
        },
        threadId: thread.id,
        runId: queued.id,
      },
      steer.event,
    ],
    [steer.job],
    [message.id],
  );
}

/** A subagent its turn ended without: it still works, and its row is not final. */
const isLeft = (item: TrackedItem) => item.payload.leftRunning === true;

/**
 * Turns a batch of normalized adapter events into domain events. Guarded: a report for an
 * attempt that is no longer current, or for a settled run, is dropped, save what a subagent left
 * running still does.
 */
export function decideAdapterReport(
  payload: Extract<InternalCommand, { type: "adapter.report" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return { kind: "drop", reason: "unknown run" };
  if (run.attempt !== payload.attempt) return { kind: "drop", reason: "superseded attempt" };
  const thread = read.thread(run.threadId);

  const scope = { threadId: run.threadId, runId: run.id };
  const events: NewEvent[] = [];
  const items = new Map<string, TrackedItem>();
  const asks = new Map<string, { id: AskId; open: boolean }>();
  const delivered = new Set<string>();
  let nextSequence = read.maxItemSequence(run.threadId) + 1;
  let status = run.status;

  const trackedItem = (nativeRef: string): TrackedItem | null => {
    const known = items.get(nativeRef);
    if (known) return known;
    const stored = read.itemByNativeRef(run.id, nativeRef);
    if (!stored) return null;
    const item = { id: stored.id, status: stored.status, payload: stored.payload };
    items.set(nativeRef, item);
    return item;
  };
  const openAskCount = () => {
    const local = [...asks.values()];
    const stored = read.openAsks(run.id).filter((a) => !local.some((l) => l.id === a.id));
    return stored.length + local.filter((a) => a.open).length;
  };

  const onItem = (e: Extract<AdapterEvent, { type: "item-updated" }>) => {
    const existing = trackedItem(e.nativeRef);
    if (!existing) {
      const id = ctx.newId("item");
      const done = TERMINAL_ITEM.has(e.status);
      const item = {
        id,
        threadId: run.threadId,
        runId: run.id,
        sequence: nextSequence++,
        kind: e.kind ?? "unknown",
        status: e.status,
        startedAt: ctx.now,
        endedAt: done ? ctx.now : null,
        // A run's usage names the account that ran it, which a thread can later leave (decision 267).
        payload:
          e.kind === "usage" && thread
            ? { ...(e.payload ?? {}), instanceId: thread.instanceId }
            : (e.payload ?? {}),
        parentItemId: e.parentNativeRef ? (trackedItem(e.parentNativeRef)?.id ?? null) : null,
      };
      items.set(e.nativeRef, { id, status: e.status, payload: item.payload });
      events.push({
        event: { type: "item.opened", payload: { item } },
        ...scope,
        meta: { nativeRef: e.nativeRef },
      });
      return;
    }
    const left = isLeft(existing);
    if (TERMINAL_ITEM.has(existing.status) && !left) return;
    const closing = TERMINAL_ITEM.has(e.status);
    existing.payload = {
      ...existing.payload,
      ...e.payload,
      ...(left && closing ? { leftRunning: false } : {}),
    };
    // One left running keeps its status until it ends: nothing of a settled run is open.
    if (!left || closing) existing.status = e.status;
    events.push({
      event: closing
        ? {
            type: "item.closed",
            payload: {
              itemId: existing.id,
              threadId: run.threadId,
              status: e.status,
              endedAt: ctx.now,
              payload: existing.payload,
            },
          }
        : {
            type: "item.updated",
            payload: {
              itemId: existing.id,
              threadId: run.threadId,
              status: existing.status,
              payload: existing.payload,
            },
          },
      ...scope,
    });
  };

  if (TERMINAL_RUN.has(run.status)) {
    // Only a subagent left running reports after its run: its row goes on, and its steps are
    // added once they are over (decision 357).
    for (const e of payload.events) {
      if (e.type !== "item-updated") continue;
      const parent = e.parentNativeRef ? trackedItem(e.parentNativeRef) : null;
      if (trackedItem(e.nativeRef) || (parent && isLeft(parent) && TERMINAL_ITEM.has(e.status))) {
        onItem(e);
      }
    }
    return events.length > 0 ? accept(events) : { kind: "drop", reason: `run is ${run.status}` };
  }

  const onAskOpened = (e: Extract<AdapterEvent, { type: "ask-opened" }>) => {
    if (asks.has(e.nativeRef) || read.askByNativeRef(run.id, e.nativeRef)) return;
    const id = ctx.newId("ask");
    asks.set(e.nativeRef, { id, open: true });
    events.push({
      event: {
        type: "ask.opened",
        payload: {
          ask: {
            id,
            threadId: run.threadId,
            runId: run.id,
            kind: e.kind,
            prompt: e.prompt,
            detail: e.detail,
            options: e.options,
            questions: e.questions,
            status: "open",
            answer: null,
            createdAt: ctx.now,
            resolvedAt: null,
          },
        },
      },
      ...scope,
      meta: { nativeRef: e.nativeRef },
    });
    if (status === "running") {
      status = "waiting";
      events.push({
        event: { type: "run.waiting", payload: { ...scope, reason: "ask" } },
        ...scope,
      });
    }
  };

  const onAskWithdrawn = (nativeRef: string) => {
    const local = asks.get(nativeRef);
    const stored = local ? null : read.askByNativeRef(run.id, nativeRef);
    const askId = local?.id ?? stored?.id;
    if (!askId || (local && !local.open) || (stored && stored.status !== "open")) return;
    asks.set(nativeRef, { id: askId, open: false });
    events.push({
      event: {
        type: "ask.withdrawn",
        payload: { askId, threadId: run.threadId, answer: null, resolvedAt: ctx.now },
      },
      ...scope,
    });
    if (status === "waiting" && openAskCount() === 0) {
      status = "running";
      events.push({ event: { type: "run.resumed", payload: scope }, ...scope });
    }
  };

  const onSteerDelivered = (messageId: string) => {
    const message = read.pendingSteers(run.id).find((m) => m.id === messageId);
    if (!message || delivered.has(message.id)) return;
    delivered.add(message.id);
    events.push({
      event: {
        type: "message.steered",
        payload: {
          threadId: run.threadId,
          runId: run.id,
          message: { ...message, steer: "delivered" },
          state: "delivered",
        },
      },
      ...scope,
    });
  };

  let ended: {
    status: "completed" | "failed";
    failure: TurnFailure | null;
    nativeTurnRef: string | undefined;
  } | null = null;
  let startup = run.startup;
  for (const e of payload.events) {
    if (ended) break;
    switch (e.type) {
      case "turn-updated":
        if (e.phase === "started") {
          if (status === "starting") {
            status = "running";
            events.push({
              event: { type: "run.started", payload: { ...scope, startedAt: ctx.now } },
              ...scope,
            });
          }
        } else if (e.phase === "failed") {
          ended = { status: "failed", failure: e.failure, nativeTurnRef: e.nativeTurnRef };
        } else {
          ended = { status: "completed", failure: null, nativeTurnRef: e.nativeTurnRef };
        }
        break;
      case "startup-updated":
        if (e.startup !== startup) {
          startup = e.startup;
          events.push({
            event: { type: "run.startupChanged", payload: { ...scope, startup } },
            ...scope,
          });
        }
        break;
      case "item-updated":
        onItem(e);
        break;
      case "ask-opened":
        onAskOpened(e);
        break;
      case "ask-resolved":
        onAskWithdrawn(e.nativeRef);
        break;
      case "steer-updated":
        onSteerDelivered(e.messageId);
        break;
      case "session-updated":
        if (thread && read.nativeSession(thread.id, thread.instanceId) !== e.nativeSessionId) {
          events.push({
            event: {
              type: "session.updated",
              payload: {
                threadId: thread.id,
                instanceId: thread.instanceId,
                nativeSessionId: e.nativeSessionId,
              },
            },
            ...scope,
          });
        }
        break;
      case "activity":
        // The batch committer hands it to the watchdog; there is nothing to store.
        break;
      case "output-delta":
        // Live text is fanned out unpersisted; the batch committer folds it into item-updated.
        break;
      case "usage-updated":
        if (thread) {
          events.push({
            event: {
              type: "thread.contextUpdated",
              payload: {
                threadId: thread.id,
                context: {
                  used: Math.max(0, Math.round(e.contextUsed)),
                  limit:
                    e.contextWindow && e.contextWindow > 0 ? Math.round(e.contextWindow) : null,
                },
              },
            },
            projectId: thread.projectId,
            threadId: thread.id,
          });
        }
        break;
      case "limits-updated":
        if (thread) {
          const current = read.instance(thread.instanceId)?.limits ?? [];
          const limits = mergeLimits(current, e.limits);
          if (JSON.stringify(current) !== JSON.stringify(limits)) {
            events.push({
              event: {
                type: "instance.limitsUpdated",
                payload: { instanceId: thread.instanceId, limits },
              },
            });
          }
        }
        break;
      case "error":
        if (e.fatal) ended = { status: "failed", failure: e.failure, nativeTurnRef: undefined };
        break;
    }
  }

  if (ended) {
    const batch: BatchState = {
      ...emptyBatch(),
      openItems: [...items.values()].filter((i) => !TERMINAL_ITEM.has(i.status)),
      knownItemIds: new Set([...items.values()].map((i) => i.id)),
      openAskIds: [...asks.values()].filter((a) => a.open).map((a) => a.id),
      closedAskIds: new Set([...asks.values()].filter((a) => !a.open).map((a) => a.id)),
      deliveredSteers: delivered,
    };
    // The provider ran a turn, so the workspace may have changed even without a started signal.
    const settled = settleRun(
      { ...run, startedAt: run.startedAt ?? ctx.now },
      ended.status,
      ended.failure,
      read,
      ctx,
      batch,
      ended.nativeTurnRef,
    );
    events.push(...settled.events);
    return accept(events, [
      ...settled.jobs,
      ...nextRunJobs(run.threadId, { runId: run.id, requeued: settled.requeued }, read, ctx),
    ]);
  }
  return accept(events);
}

/** A job that could not do its work: settle the run it was for, if still unsettled. */
export function decideJobFailed(
  payload: Extract<InternalCommand, { type: "job.failed" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  if (WORKSPACE_JOBS.has(payload.jobType)) return decideWorkspaceJobFailed(payload, read, ctx);
  if (!payload.runId) return accept([]);
  // A failed steer delivery leaves the message pending; it is requeued when the turn ends.
  if (payload.jobType === "turn-steer") return accept([]);
  return failRun(payload.runId, payload.failure, read, ctx);
}

/**
 * The run's provider process is gone (server restart, or the agent process died). The run
 * continues by resuming the provider's conversation when the provider can, the run was not
 * waiting on the user, no Stop was asked for, and the recovery cap allows. Nothing ever answers an
 * ask on the user's behalf: a run waiting on one fails instead.
 */
export function decideRunLost(
  payload: Extract<InternalCommand, { type: "run.lost" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return { kind: "drop", reason: "unknown run" };
  if (TERMINAL_RUN.has(run.status)) return { kind: "drop", reason: `run is ${run.status}` };
  const thread = read.thread(run.threadId);
  const resumable =
    thread !== null &&
    thread.archivedAt === null &&
    ctx.instances.get(thread.instanceId)?.resume === true &&
    run.status !== "waiting" &&
    run.stopRequestedAt === null &&
    run.recoveries < RECOVERY_CAP &&
    read.openAsks(run.id).length === 0;
  const sequence = read.maxItemSequence(run.threadId) + 1;
  if (!resumable) {
    const settled = settleRun(run, "failed", payload.failure, read, ctx);
    return accept(
      [
        ...settled.events,
        noticeEvent(run, ctx, sequence, {
          level: "error",
          code: "process_lost",
          textKey:
            run.recoveries >= RECOVERY_CAP ? "notice.recoveryCapReached" : "notice.processLost",
          params: { cap: RECOVERY_CAP },
          action: "retry",
        }),
      ],
      [
        ...settled.jobs,
        ...nextRunJobs(run.threadId, { runId: run.id, requeued: settled.requeued }, read, ctx),
      ],
    );
  }

  // Partial items from the lost attempt end failed; the continuation opens fresh ones.
  const events: NewEvent[] = read.openItems(run.id).map((item) => ({
    event: {
      type: "item.closed",
      payload: {
        itemId: item.id,
        threadId: run.threadId,
        status: "failed",
        endedAt: ctx.now,
        payload: item.payload,
      },
    },
    threadId: run.threadId,
    runId: run.id,
  }));
  const recoveries = run.recoveries + 1;
  events.push(
    noticeEvent(run, ctx, sequence, {
      level: "warning",
      code: "process_lost",
      textKey: "notice.continuing",
      params: { attempt: recoveries, cap: RECOVERY_CAP },
    }),
    {
      event: {
        type: "run.recovering",
        payload: { runId: run.id, threadId: run.threadId, recoveries },
      },
      threadId: run.threadId,
      runId: run.id,
    },
  );
  return accept(events, [turnStartJob(run.threadId, run.id, ctx, true)]);
}

/** Shutdown or force stop: the run ends interrupted without waiting for the provider. */
export function decideRunAbandon(
  payload: Extract<InternalCommand, { type: "run.abandon" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return { kind: "drop", reason: "unknown run" };
  if (TERMINAL_RUN.has(run.status)) return { kind: "drop", reason: `run is ${run.status}` };
  const settled = settleRun({ ...run, stopRequestedAt: ctx.now }, "completed", null, read, ctx);
  const events = [...settled.events];
  const thread = read.thread(run.threadId);
  const queued = read.nextQueuedRun(run.threadId) !== null || settled.requeued.length > 0;
  if (thread && !thread.queuePaused && queued) {
    events.push({
      event: { type: "thread.queuePaused", payload: { threadId: run.threadId, reason: "stop" } },
      threadId: run.threadId,
    });
  }
  return accept(events, settled.jobs);
}

/**
 * The attempt's no-response notice that still stands, or the ref the next one takes: a run that
 * resumed and went silent again gets a new notice where it stopped (decision 362).
 */
function silentNotice(runId: RunId, attempt: number, read: ReadModel) {
  const first = `notice:silent:${attempt}`;
  for (let n = 1; ; n += 1) {
    const ref = n === 1 ? first : `${first}:${n}`;
    const item = read.itemByNativeRef(runId, ref);
    if (item?.payload.cleared !== true) return { ref, standing: item };
  }
}

/** The watchdog saw no progress: a notice offers Force stop. One of each kind stands at a time. */
export function decideRunNoResponse(
  payload: Extract<InternalCommand, { type: "run.noResponse" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(payload.runId);
  if (!run || !ACTIVE_RUN.has(run.status)) return { kind: "drop", reason: "run not active" };
  const silent = payload.kind === "silent" ? silentNotice(run.id, run.attempt, read) : null;
  const ref = silent?.ref ?? `notice:${payload.kind}:${run.attempt}`;
  if (read.itemByNativeRef(run.id, ref)) return { kind: "drop", reason: "already noticed" };
  return accept([
    noticeEvent(
      run,
      ctx,
      read.maxItemSequence(run.threadId) + 1,
      {
        level: "warning",
        code: payload.kind === "silent" ? "no_response" : "stop_unacknowledged",
        textKey: payload.kind === "silent" ? "notice.noResponse" : "notice.stopUnacknowledged",
        action: "force-stop",
      },
      ref,
    ),
  ]);
}

/** The silent run went on, or ended: its notice, and the Force stop on it, no longer apply. */
export function decideRunResponding(
  payload: Extract<InternalCommand, { type: "run.responding" }>["payload"],
  read: ReadModel,
): Decision {
  const run = read.run(payload.runId);
  if (!run) return { kind: "drop", reason: "unknown run" };
  const events: NewEvent[] = [];
  // A run continued after its process was lost answers in a later attempt than the notice's.
  for (let attempt = 1; attempt <= run.attempt; attempt += 1) {
    const { standing } = silentNotice(run.id, attempt, read);
    if (!standing) continue;
    events.push({
      event: {
        type: "item.updated",
        payload: {
          itemId: standing.id,
          threadId: run.threadId,
          status: standing.status,
          payload: { ...standing.payload, cleared: true },
        },
      },
      threadId: run.threadId,
      runId: run.id,
    });
  }
  return accept(events);
}

function failRun(
  runId: RunView["id"],
  failure: TurnFailure,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const run = read.run(runId);
  if (!run) return { kind: "drop", reason: "unknown run" };
  if (TERMINAL_RUN.has(run.status)) return { kind: "drop", reason: `run is ${run.status}` };
  const settled = settleRun(run, "failed", failure, read, ctx);
  return accept(settled.events, [
    ...settled.jobs,
    ...nextRunJobs(run.threadId, { runId: run.id, requeued: settled.requeued }, read, ctx),
  ]);
}
