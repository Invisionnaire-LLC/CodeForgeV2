import {
  type AskId,
  type InstanceId,
  type MessageId,
  type MessageView,
  type ModelSelection,
  type RunId,
  type RuntimeMode,
  speedFor,
  type ThreadId,
} from "@codeforge/contracts";
import type { IdGenerator, Logger, Scheduler } from "@codeforge/shared";
import type { ProviderAdapter, ProviderSession, ToolServer, TurnAttachment } from "./adapter.ts";
import type { BatchCommitter } from "./batchCommitter.ts";
import { threadDirectory } from "./decide/checkpoint.ts";
import { effectiveMode } from "./decide/instance.ts";
import type { Engine } from "./engine.ts";
import { JobError, type JobHandler } from "./jobs.ts";

export interface SessionManagerDeps {
  adapterFor(instanceId: InstanceId): ProviderAdapter | null;
  committer: BatchCommitter;
  ids: IdGenerator;
  logger: Logger;
  /** A session ended on its own (process exit): settle or continue whatever it was running. */
  onSessionExit(threadId: ThreadId, reason: string): void;
  /** For idle tracking; the system clock when absent. */
  now?: () => number;
  /** CodeForge's tools for a thread's sessions (M8), when the server offers them. */
  toolServerFor?(threadId: ThreadId): ToolServer | null;
}

export interface SessionManager {
  getOrOpen(options: {
    instanceId: InstanceId;
    threadId: ThreadId;
    cwd: string;
    runtimeMode: RuntimeMode;
    resumeRef?: string | undefined;
    modelSelection?: ModelSelection | undefined;
  }): Promise<ProviderSession>;
  /** The live session for a thread, if one is open. */
  get(instanceId: InstanceId, threadId: ThreadId): ProviderSession | null;
  /** The mode the open session started in, if one is open. */
  openMode(instanceId: InstanceId, threadId: ThreadId): RuntimeMode | null;
  /** Force stop: kill the session's process tree. The next turn opens a fresh session. */
  terminate(instanceId: InstanceId, threadId: ThreadId): Promise<void>;
  /**
   * Closes sessions unused for `idleMs` whose thread has nothing in flight (04, session manager).
   * The conversation stays stored: the next turn resumes it. Returns how many closed.
   */
  closeIdle(idleMs: number, busy: (threadId: ThreadId) => boolean): Promise<number>;
  closeAll(): Promise<void>;
}

interface Entry {
  session: Promise<ProviderSession>;
  live: ProviderSession | null;
  cleanup: (() => void)[];
  /** Ended on purpose (force stop, shutdown): not a process loss. */
  ending: boolean;
  mode: RuntimeMode;
  threadId: ThreadId;
  /** The last turn or provider event. */
  lastUsed: number;
}

/** Owns session lifetime keyed by (instance, thread): opened lazily, reused across runs. */
export function createSessionManager(deps: SessionManagerDeps): SessionManager {
  const sessions = new Map<string, Entry>();
  const now = deps.now ?? (() => Date.now());
  let closing = false;
  const keyOf = (instanceId: InstanceId, threadId: ThreadId) => `${instanceId}:${threadId}`;

  return {
    getOrOpen({ instanceId, threadId, cwd, runtimeMode, resumeRef, modelSelection }) {
      const key = keyOf(instanceId, threadId);
      const existing = sessions.get(key);
      if (existing) {
        existing.lastUsed = now();
        return existing.session;
      }

      const adapter = deps.adapterFor(instanceId);
      if (!adapter) {
        return Promise.reject(new JobError("instance_disabled", "This provider is not available."));
      }
      const toolServer = deps.toolServerFor?.(threadId) ?? null;
      const entry: Entry = {
        session: adapter
          .openSession({
            sessionId: deps.ids.next("session"),
            threadId,
            cwd,
            runtimeMode,
            ...(adapter.capabilities.resume && resumeRef ? { resumeRef } : {}),
            ...(modelSelection ? { modelSelection } : {}),
            ...(toolServer ? { toolServer } : {}),
          })
          .then((session) => {
            entry.live = session;
            entry.cleanup.push(
              session.onEvent((event) => {
                entry.lastUsed = now();
                deps.committer.accept(threadId, event);
              }),
              session.onExit((reason) => {
                if (sessions.get(key) === entry) sessions.delete(key);
                deps.committer.flushAll();
                for (const off of entry.cleanup) off();
                deps.logger.info("session exited", { threadId, reason });
                if (!closing && !entry.ending) deps.onSessionExit(threadId, reason);
              }),
            );
            deps.logger.info("session opened", { threadId, sessionId: session.sessionId });
            return session;
          }),
        live: null,
        cleanup: [],
        ending: false,
        mode: runtimeMode,
        threadId,
        lastUsed: now(),
      };
      entry.session.catch(() => {
        if (sessions.get(key) === entry) sessions.delete(key);
      });
      sessions.set(key, entry);
      return entry.session;
    },
    get(instanceId, threadId) {
      return sessions.get(keyOf(instanceId, threadId))?.live ?? null;
    },
    openMode(instanceId, threadId) {
      return sessions.get(keyOf(instanceId, threadId))?.mode ?? null;
    },
    async terminate(instanceId, threadId) {
      const key = keyOf(instanceId, threadId);
      const entry = sessions.get(key);
      if (!entry) return;
      entry.ending = true;
      sessions.delete(key);
      const session = await entry.session.catch(() => null);
      await session?.kill();
      deps.committer.flushAll();
      for (const off of entry.cleanup) off();
    },
    async closeIdle(idleMs, busy) {
      const cutoff = now() - idleMs;
      const idle = [...sessions.entries()].filter(
        ([, entry]) =>
          entry.live &&
          entry.lastUsed < cutoff &&
          !busy(entry.threadId) &&
          !entry.live.backgroundWork?.(),
      );
      for (const [key, entry] of idle) {
        entry.ending = true;
        sessions.delete(key);
        await entry.live?.close().catch(() => {});
        for (const off of entry.cleanup) off();
        deps.logger.info("idle session closed", { threadId: entry.threadId });
      }
      return idle.length;
    },
    async closeAll() {
      closing = true;
      const entries = [...sessions.values()];
      sessions.clear();
      await Promise.allSettled(
        entries.map(async (entry) => {
          entry.ending = true;
          const session = await entry.session;
          await session.close();
          for (const off of entry.cleanup) off();
        }),
      );
    },
  };
}

export interface TurnJobDeps {
  engine: Engine;
  sessions: SessionManager;
  ids: IdGenerator;
  scheduler: Scheduler;
  /** I/O stays outside core: the server checks the folder on disk. */
  workspaceExists(path: string): Promise<boolean>;
  /** How long a Stop waits for the provider's turn-started signal (04). */
  stopGateMs?: number;
}

/**
 * The first message of a fresh conversation that replaces one the new account cannot continue, or
 * one the provider no longer has (05 rule 15): a bounded summary of the thread so far, then the
 * user's message.
 */
export function handoffText(
  history: readonly { role: "user" | "assistant"; text: string }[],
  message: string,
  maxChars = 12_000,
  reason: "account" | "lost" = "account",
): string {
  const lines: string[] = [];
  let budget = maxChars;
  for (const entry of [...history].reverse()) {
    const text = entry.text.length > 2000 ? `${entry.text.slice(0, 2000)}…` : entry.text;
    const line = `${entry.role === "user" ? "User" : "Assistant"}: ${text}`;
    if (line.length > budget) break;
    budget -= line.length;
    lines.unshift(line);
  }
  if (lines.length === 0) return message;
  return [
    reason === "account"
      ? "This conversation continues an earlier one held with another account. Here is what was said, oldest first:"
      : "This conversation continues an earlier one that could not be reopened. Here is what was said, oldest first:",
    "",
    ...lines,
    "",
    "The new message follows.",
    "",
    message,
  ].join("\n");
}

/** What a continuation tells the agent after its process was lost. */
export const CONTINUATION_TEXT =
  "Your previous session was interrupted unexpectedly (the process stopped). Continue the task from where you left off. Do not repeat work that is already done.";

const TERMINAL = new Set(["completed", "failed", "interrupted"]);

/**
 * turn-start: begin the attempt, open or reuse the session (resuming the provider's conversation
 * when it can), deliver the user message, or the continuation after a process loss.
 */
export function createTurnStartHandler(deps: TurnJobDeps): JobHandler<"turn-start"> {
  return async ({ runId, continuation }) => {
    const { engine } = deps;
    const queued = engine.read.run(runId);
    // Idempotent: a crash after the side effect replays the job, which then finds nothing to do.
    if (queued?.status !== "queued") return;

    engine.submit(deps.ids.next("command"), { type: "run.begin", payload: { runId } });
    const run = engine.read.run(runId);
    const thread = engine.read.thread(queued.threadId);
    const project = thread ? engine.read.project(thread.projectId) : null;
    const message = engine.read.userMessageOfRun(runId);
    if (run?.status !== "starting" || !thread || !project) return;
    if (!continuation && !message) return;

    if (thread.worktree && thread.worktree.state !== "ready") {
      throw new JobError(
        "worktree_failed",
        thread.worktree.error ?? "The thread's worktree could not be created.",
      );
    }
    // A worktree thread's agent works in its worktree, never the project root (S34).
    const cwd = threadDirectory(thread, project.rootPath);
    if (!(await deps.workspaceExists(cwd))) {
      throw new JobError("workspace_missing", `The project folder is missing: ${cwd}`);
    }
    const instance = engine.read.instance(thread.instanceId);
    const runtimeMode = effectiveMode(thread, instance);
    // The account's speed stands in for a thread without one (decision 332).
    const speed = speedFor(thread.modelSelection, instance);
    const modelSelection = { ...thread.modelSelection, speed };
    // Entering or leaving full access is decided when a provider process starts: reopen it
    // (resuming the conversation). Other mode changes apply to the live session.
    const openMode = deps.sessions.openMode(thread.instanceId, thread.id);
    if (
      openMode !== null &&
      openMode !== runtimeMode &&
      (openMode === "full-access" || runtimeMode === "full-access")
    ) {
      await deps.sessions.terminate(thread.instanceId, thread.id);
    }
    const resumeRef = thread.handoffPending
      ? undefined
      : (engine.read.nativeSession(thread.id, thread.instanceId) ?? undefined);
    const opening = deps.sessions.openMode(thread.instanceId, thread.id) === null;
    const session = await deps.sessions.getOrOpen({
      instanceId: thread.instanceId,
      threadId: thread.id,
      cwd,
      runtimeMode,
      resumeRef,
      modelSelection,
    });
    // The stored conversation is gone: go on in the new one, with a summary (05 rule 15).
    const lost = opening && resumeRef !== undefined && session.resumeLost === true;
    if (lost) {
      engine.submit(deps.ids.next("command"), {
        type: "run.conversationLost",
        payload: { runId },
      });
    }
    const userText = message?.text ?? "";
    // The history of runs before this one (a continuation's own message included).
    const history =
      thread.handoffPending || lost
        ? engine.read.recentConversation(thread.id, 40).slice(0, continuation ? undefined : -1)
        : [];
    const text = continuation ? CONTINUATION_TEXT : userText;
    await session.startTurn({
      runId,
      attempt: run.attempt,
      text: thread.handoffPending
        ? handoffText(history, text)
        : lost
          ? handoffText(history, text, undefined, "lost")
          : text,
      ...(continuation ? { continuation: true } : {}),
      attachments: continuation ? [] : attachmentsOf(engine, message),
      modelSelection,
      runtimeMode,
    });
    if (thread.handoffPending) {
      engine.submit(deps.ids.next("command"), {
        type: "thread.handoffDone",
        payload: { threadId: thread.id },
      });
    }
  };
}

/** A message's files as an adapter takes them: with their paths in the data directory. */
const attachmentsOf = (engine: Engine, message: MessageView | null): TurnAttachment[] =>
  (message?.attachments ?? []).flatMap((ref) => {
    const a = engine.read.attachment(ref.id);
    return a ? [{ name: a.name, mime: a.mime, kind: a.kind, path: a.path }] : [];
  });

/** Resolves once the run has left `starting`, or after `ms`. */
function whenStarted(deps: TurnJobDeps, runId: RunId, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const status = deps.engine.read.run(runId)?.status;
    if (status !== "starting" && status !== "queued") {
      resolve();
      return;
    }
    let cancel = () => {};
    const off = deps.engine.onEvents((events) => {
      if (events.some((e) => e.runId === runId && e.type !== "run.stopRequested")) {
        const now = deps.engine.read.run(runId)?.status;
        if (now !== "starting" && now !== "queued") {
          off();
          cancel();
          resolve();
        }
      }
    });
    cancel = deps.scheduler.setTimeout(() => {
      off();
      resolve();
    }, ms);
  });
}

/**
 * turn-interrupt: ask the provider to cancel, only after it signalled the turn started (bounded
 * wait). Force stop kills the session's process tree and settles the run as interrupted.
 */
export function createTurnInterruptHandler(deps: TurnJobDeps): JobHandler<"turn-interrupt"> {
  return async ({ runId, force }) => {
    const run = deps.engine.read.run(runId);
    if (!run || TERMINAL.has(run.status)) return;
    const thread = deps.engine.read.thread(run.threadId);
    if (!thread) return;
    if (force) {
      await deps.sessions.terminate(thread.instanceId, thread.id);
      deps.engine.submit(deps.ids.next("command"), {
        type: "run.abandon",
        payload: { runId, reason: "force-stop" },
      });
      return;
    }
    await whenStarted(deps, runId, deps.stopGateMs ?? 10_000);
    const current = deps.engine.read.run(runId);
    if (!current || TERMINAL.has(current.status)) return;
    const session = deps.sessions.get(thread.instanceId, thread.id);
    // No live session means nothing is running: the job failure settles the run as interrupted.
    if (!session) throw new JobError("cancelled", "There was no live session to stop.");
    await session.interrupt({ runId, attempt: current.attempt });
  };
}

/** turn-steer: deliver a message into the live turn; the provider confirms when it was read. */
export function createTurnSteerHandler(deps: TurnJobDeps): JobHandler<"turn-steer"> {
  return async ({ runId, messageId }: { runId: RunId; messageId: MessageId }) => {
    const run = deps.engine.read.run(runId);
    const message = deps.engine.read.message(messageId);
    if (!run || !message || message.steer !== "pending" || TERMINAL.has(run.status)) return;
    const thread = deps.engine.read.thread(run.threadId);
    const session = thread ? deps.sessions.get(thread.instanceId, thread.id) : null;
    if (!session) throw new JobError("process_lost", "The agent is not running.");
    await session.steer(
      { runId, attempt: run.attempt },
      { messageId, text: message.text, attachments: attachmentsOf(deps.engine, message) },
    );
  };
}

/**
 * mode-apply: the thread's mode changed while a run was going; the live session takes it, so the
 * agent's next action follows it (decision 221). With no live session, or an adapter that takes a
 * mode only with a turn, there is nothing to do: the next turn's start carries the mode.
 */
export function createModeApplyHandler(
  deps: Pick<TurnJobDeps, "engine" | "sessions">,
): JobHandler<"mode-apply"> {
  return async ({ threadId }) => {
    const thread = deps.engine.read.thread(threadId);
    if (!thread) return;
    const session = deps.sessions.get(thread.instanceId, thread.id);
    if (!session?.applyMode) return;
    await session.applyMode({
      runtimeMode: effectiveMode(thread, deps.engine.read.instance(thread.instanceId)),
      agentMode: thread.modelSelection.agentMode,
    });
  };
}

/** A usage-limited run's retry time came: the decider checks it still applies (05 rule 17). */
export function createRetryDueHandler(
  deps: Pick<TurnJobDeps, "engine" | "ids">,
): JobHandler<"run-retry-due"> {
  return async (payload) => {
    deps.engine.submit(deps.ids.next("command"), { type: "run.retryDue", payload });
  };
}

/** ask-respond: deliver the recorded answer to the provider that asked. */
export function createAskRespondHandler(deps: TurnJobDeps): JobHandler<"ask-respond"> {
  return async ({ askId }: { askId: AskId }) => {
    const ask = deps.engine.read.ask(askId);
    if (!ask?.answer) return;
    const thread = deps.engine.read.thread(ask.threadId);
    const session = thread ? deps.sessions.get(thread.instanceId, thread.id) : null;
    if (!session)
      throw new JobError("process_lost", "The agent stopped before the answer arrived.");
    await session.respond(ask.nativeRef, ask.answer);
  };
}
