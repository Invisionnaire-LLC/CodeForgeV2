import type { AskAnswer, SessionId } from "@codeforge/contracts";
import type { Cancel, Scheduler } from "@codeforge/shared";
import type {
  AdapterEvent,
  Capabilities,
  ProviderAdapter,
  ProviderSession,
  StartTurnInput,
  TurnRef,
} from "../adapter.ts";

/** A real child process standing in for an agent CLI, so tests can kill it and check orphans. */
export interface AgentProcess {
  readonly pid: number;
  kill(): Promise<void>;
  onExit(listener: (reason: string) => void): void;
}

/** Writes a file for the `/edit` script; the server confines it to the session's folder. */
export interface ReplayFiles {
  write(cwd: string, path: string, text: string): Promise<{ existed: boolean }>;
}

export interface ReplayOptions {
  /** Without it, `/edit` describes the edit but writes nothing. */
  files?: ReplayFiles;
  /** Tests override declared capabilities (a provider without conversation rollback, S32). */
  capabilities?: Partial<Capabilities>;
  scheduler: Scheduler;
  /** For `/limit` reset times; the system clock when absent. */
  clock?: { now(): number };
  /** Delay before the provider reports the turn started. */
  startDelayMs?: number;
  /** Delay between streamed chunks. */
  chunkDelayMs?: number;
  /** When set, each session runs on a real child process (server tests, crash tests). */
  spawnAgentProcess?: () => AgentProcess;
}

const defaultCapabilities: Capabilities = {
  resume: true,
  steer: true,
  rollback: "conversation",
  runtimeModes: ["supervised"],
  liveModelChange: true,
  usage: true,
  attachments: { images: true, files: true },
  rollbackPastCompaction: true,
  oneShot: true,
};

/** A pretend context window: roughly four characters per token. */
const REPLAY_CONTEXT_WINDOW = 200_000;

/** Words and the whitespace after them, so chunks rejoin into the exact text. */
export function chunkText(text: string, wordsPerChunk = 2): string[] {
  const tokens = text.match(/\S+\s*|\s+/g) ?? [];
  const chunks: string[] = [];
  for (let i = 0; i < tokens.length; i += wordsPerChunk) {
    chunks.push(tokens.slice(i, i + wordsPerChunk).join(""));
  }
  return chunks;
}

type Script =
  | "reply"
  | "fail"
  | "limit"
  | "agent"
  | "compact"
  | "ask"
  | "hang"
  | "slow"
  | "continue"
  | "edit"
  | "recall";

/** A summary handoff ends with the user's own message: commands are read from that part. */
const HANDOFF_MARK = "\n\nThe new message follows.\n\n";
const commandOf = (text: string) => {
  const at = text.lastIndexOf(HANDOFF_MARK);
  return at < 0 ? text : text.slice(at + HANDOFF_MARK.length).trim();
};

export function replyFor(
  text: string,
  continuation = false,
): { reply: string; fail: boolean; script: Script } {
  const trimmed = text.trim();
  if (continuation) {
    return {
      script: "continue",
      fail: false,
      reply: "Continuing after the interruption: picked up where I left off and finished.",
    };
  }
  const command = commandOf(trimmed);
  const script: Script = command.startsWith("/fail")
    ? "fail"
    : command.startsWith("/limit")
      ? "limit"
      : command.startsWith("/ask")
        ? "ask"
        : command.startsWith("/hang")
          ? "hang"
          : command.startsWith("/slow")
            ? "slow"
            : command.startsWith("/agent")
              ? "agent"
              : command.startsWith("/compact")
                ? "compact"
                : "reply";
  const quoted = trimmed
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  switch (script) {
    case "fail":
      return {
        script,
        fail: true,
        reply: `${quoted}\n\nStarting on that now. Reading the project layout first, then I will`,
      };
    case "limit":
      return {
        script,
        fail: true,
        reply: "Starting on that now. Reading the project layout first",
      };
    case "ask":
      return {
        script,
        fail: false,
        reply: "I want to run a command to check the project. I will ask for approval first.",
      };
    case "hang":
      return { script, fail: false, reply: "Thinking about this one" };
    case "compact":
      return { script, fail: false, reply: "I compacted the conversation to save room." };
    case "agent":
      return {
        script,
        fail: false,
        reply:
          "The helper agent looked around: the tests live next to the code, in `*.test.ts` files.",
      };
    case "slow":
      return {
        script,
        fail: false,
        reply: Array.from({ length: 120 }, (_, i) => `Step ${i + 1} of a long task.`).join("\n"),
      };
    default:
      return {
        script,
        fail: false,
        reply: [
          "You said:",
          "",
          quoted,
          "",
          "I am the **replay provider**: a scripted stand-in for a real coding agent. I do not read or change any files. I stream this reply a couple of words at a time, so the timeline, run status and sidebar can be built and tested without spending tokens.",
          "",
          "Try these:",
          "- `/ask` raises an approval, as a real agent does before running a command.",
          "- `/slow` streams a long reply, to try Stop, steering and queueing.",
          "- `/hang` ignores Stop and goes silent, to try Force stop.",
          "- `/fail` shows how a failed run looks.",
          "- `/agent` runs a helper agent whose own steps show nested under it.",
          "- `/limit 60` hits a usage limit that resets in 60 seconds; a retry after that works.",
          "- `/edit a.txt b.txt` writes those files in the project, to try diffs and rollback.",
          "- `/recall` lists what you said earlier in this conversation (it forgets rolled-back turns).",
        ].join("\n"),
      };
  }
}

/** What the replay "agent" remembers: user messages per conversation, kept for the process's life. */
type Conversations = Map<string, string[]>;

/** The free "replay" provider kind: plays a scripted conversation (05, adapter test kit). */
export function createReplayAdapter(options: ReplayOptions): ProviderAdapter {
  const startDelayMs = options.startDelayMs ?? 150;
  const chunkDelayMs = options.chunkDelayMs ?? 30;
  const conversations: Conversations = new Map();
  let forks = 0;
  return {
    kind: "replay",
    capabilities: { ...defaultCapabilities, ...options.capabilities },
    async openSession({ sessionId, cwd, resumeRef }): Promise<ProviderSession> {
      // Conversations live in memory: after a restart the old ones are gone (05 rule 15).
      const lost = resumeRef !== undefined && !conversations.has(resumeRef);
      const conversation = resumeRef && !lost ? resumeRef : `replay-${sessionId}`;
      if (!conversations.has(conversation)) conversations.set(conversation, []);
      const session = createReplaySession(
        { sessionId, cwd, conversation, conversations },
        options,
        startDelayMs,
        chunkDelayMs,
      );
      return lost ? { ...session, resumeLost: true } : session;
    },
    // One-shot calls answer from the prompt alone, so titles and commit messages can be tested
    // without a model (05 rule 20).
    async sideCall({ prompt }) {
      const between = (tag: string) => {
        const start = prompt.indexOf(`<${tag}>\n`);
        const end = prompt.indexOf(`\n</${tag}>`, start);
        return start < 0 || end < 0 ? "" : prompt.slice(start + tag.length + 3, end);
      };
      const conversation = between("conversation");
      if (conversation || prompt.includes("<message>")) {
        // A new title for a thread comes from the last thing its user said.
        const words = (conversation.split("User: ").at(-1) || between("message"))
          .replace(/[^\p{L}\p{N}\s]/gu, " ")
          .split(/\s+/)
          .filter(Boolean);
        return words
          .slice(0, 6)
          .map((w) => w[0]?.toUpperCase() + w.slice(1))
          .join(" ");
      }
      const files = between("files").split("\n").filter(Boolean);
      return `Update ${files.length === 1 ? files[0] : `${files.length} files`} (replay)\n\nWritten by the replay provider from the change itself.`;
    },
    async rollbackConversation({ resumeRef, toTurnRef }) {
      // A turn ref is "<conversation>#<messages kept>": absolute, so a retry rewinds no further.
      const [source = resumeRef, kept = "0"] = toTurnRef.split("#");
      const history = conversations.get(source) ?? conversations.get(resumeRef) ?? [];
      forks += 1;
      const forked = `${source}~${forks}`;
      conversations.set(forked, history.slice(0, Number(kept)));
      return forked;
    },
  };
}

interface SessionContext {
  sessionId: SessionId;
  cwd: string;
  conversation: string;
  conversations: Conversations;
}

function createReplaySession(
  context: SessionContext,
  options: ReplayOptions,
  startDelayMs: number,
  chunkDelayMs: number,
): ProviderSession {
  const { sessionId, conversation, conversations } = context;
  const { scheduler } = options;
  const listeners = new Set<(event: AdapterEvent) => void>();
  const exitListeners = new Set<(reason: string) => void>();
  let timers: Cancel[] = [];
  let turnCount = 0;
  let current: { ref: TurnRef; script: Script; ended: boolean } | null = null;
  let pendingAsk: { nativeRef: string; resume(answer: AskAnswer): void } | null = null;
  let exited = false;

  const agent = options.spawnAgentProcess?.();
  const exit = (reason: string) => {
    if (exited) return;
    exited = true;
    for (const cancel of timers) cancel();
    timers = [];
    for (const listener of exitListeners) listener(reason);
    exitListeners.clear();
  };
  agent?.onExit((reason) => exit(`agent process exited (${reason})`));

  const emit = (event: AdapterEvent) => {
    if (exited) return;
    for (const listener of listeners) listener(event);
  };
  const play = (steps: (() => void)[], firstDelay: number) => {
    let at = firstDelay;
    timers.push(
      ...steps.map((step, index) => {
        if (index > 0) at += chunkDelayMs;
        return scheduler.setTimeout(step, at);
      }),
    );
  };
  const textSteps = (ref: TurnRef, nativeRef: string, text: string, close: boolean) => [
    () =>
      emit({
        type: "item-updated",
        ...ref,
        nativeRef,
        kind: "assistant-text",
        status: "running",
        payload: { text: "" },
      }),
    ...chunkText(text).map(
      (chunk) => () => emit({ type: "output-delta", ...ref, nativeRef, text: chunk }),
    ),
    ...(close
      ? [() => emit({ type: "item-updated", ...ref, nativeRef, status: "done", payload: { text } })]
      : []),
  ];
  const history = () => conversations.get(conversation) ?? [];
  const turnRef = () => `${conversation}#${history().length}`;
  const endTurn = (ref: TurnRef) => () => {
    if (current?.ref.runId === ref.runId) current.ended = true;
    const chars = history().reduce((sum, text) => sum + text.length + 600, 4000);
    emit({
      type: "usage-updated",
      ...ref,
      contextUsed: Math.round(chars / 4),
      contextWindow: REPLAY_CONTEXT_WINDOW,
    });
    emit({ type: "turn-updated", phase: "ended", ...ref, nativeTurnRef: turnRef() });
  };

  return {
    sessionId,
    async startTurn(input: StartTurnInput) {
      turnCount += 1;
      const turn = turnCount;
      const ref: TurnRef = { runId: input.runId, attempt: input.attempt };
      // Scoped to the session: a resumed run's new session must not collide with the old one's items.
      const tag = `${sessionId}-turn-${turn}`;
      const nativeRef = `${tag}-text`;
      const earlier = [...history()];
      if (!input.continuation) history().push(input.text.trim());
      const trimmed = commandOf(input.text.trim());
      const special = input.continuation
        ? null
        : trimmed.startsWith("/edit")
          ? "edit"
          : trimmed.startsWith("/recall")
            ? "recall"
            : null;
      const planned =
        special === "recall"
          ? {
              script: "recall" as const,
              fail: false,
              reply:
                earlier.length === 0
                  ? "This conversation has no earlier messages."
                  : [
                      "Earlier in this conversation you said:",
                      "",
                      ...earlier.map((m) => `- ${m}`),
                    ].join("\n"),
            }
          : special === "edit"
            ? { script: "edit" as const, fail: false, reply: "" }
            : replyFor(input.text, input.continuation);
      let { fail, script, reply } = planned;
      let resetAt: number | undefined;
      if (script === "limit" && input.attempt > 1) {
        // A retry comes only after the reset (the core refuses one before it): carry on.
        script = "reply";
        fail = false;
        reply = "The usage limit reset, so I carried on and finished.";
      } else if (script === "limit") {
        const seconds = Number(trimmed.split(/\s+/)[1] ?? 60);
        const ms = Math.min(Math.max(Number.isFinite(seconds) ? seconds : 60, 1), 86_400) * 1000;
        resetAt = (options.clock ?? Date).now() + ms;
      }
      if (input.attachments && input.attachments.length > 0) {
        const list = input.attachments.map((x) => `\`${x.name}\` (${x.kind})`).join(", ");
        reply = `You attached ${list}. I can see ${input.attachments.length === 1 ? "it" : "them"} in the data folder, outside the project.\n\n${reply}`;
      }
      current = { ref, script, ended: false };
      const steps: (() => void)[] = [
        () => emit({ type: "turn-updated", phase: "started", ...ref }),
        () => emit({ type: "session-updated", ...ref, nativeSessionId: conversation }),
      ];
      if (script === "edit") {
        const files = trimmed.split(/\s+/).slice(1);
        const paths = files.length > 0 ? files : [`notes/replay-${turn}.md`];
        const changes = await Promise.all(
          paths.map(async (path) => {
            const text = `Written by the replay provider, turn ${turn}.\n${trimmed}\n`;
            const result = await options.files
              ?.write(context.cwd, path, text)
              .catch((error: unknown) => ({
                error: error instanceof Error ? error.message : String(error),
              }));
            return { path, text, result };
          }),
        );
        const failed = changes.filter((c) => c.result && "error" in c.result);
        reply = options.files
          ? failed.length > 0
            ? `I could not write ${failed.map((c) => c.path).join(", ")}.`
            : `I wrote ${paths.length === 1 ? "one file" : `${paths.length} files`}: ${paths.map((p) => `\`${p}\``).join(", ")}.`
          : "Editing is not available here, so I wrote nothing.";
        steps.push(() =>
          emit({
            type: "item-updated",
            ...ref,
            nativeRef: `${tag}-edit`,
            kind: "file-change",
            status: failed.length > 0 ? "failed" : "done",
            payload: {
              changes: changes.map((c) => ({
                path: c.path,
                kind:
                  c.result && "existed" in c.result && c.result.existed ? "modified" : "written",
                preview: c.text
                  .trimEnd()
                  .split("\n")
                  .map((line) => `+${line}`)
                  .join("\n"),
              })),
            },
          }),
        );
      }
      if (script === "compact") {
        steps.push(() =>
          emit({
            type: "item-updated",
            ...ref,
            nativeRef: `${tag}-compaction`,
            kind: "compaction",
            status: "done",
            payload: {},
          }),
        );
      }
      if (script === "agent") {
        // A subagent with its own steps, nested under its call (05 rule 14).
        const agentRef = `${tag}-agent`;
        const inner = { ...ref, parentNativeRef: agentRef };
        steps.push(
          () =>
            emit({
              type: "item-updated",
              ...ref,
              nativeRef: agentRef,
              kind: "subagent",
              status: "running",
              payload: {
                label: "Find where the tests live",
                agentType: "explore",
                prompt: "Find where this project keeps its tests.",
                model: "replay",
              },
            }),
          () =>
            emit({
              type: "item-updated",
              ...inner,
              nativeRef: `${agentRef}-text`,
              kind: "assistant-text",
              status: "done",
              payload: { text: "Searching the project for test files." },
            }),
          () =>
            emit({
              type: "item-updated",
              ...inner,
              nativeRef: `${agentRef}-grep`,
              kind: "tool-call",
              status: "running",
              payload: { name: "Grep", summary: "describe(" },
            }),
          () =>
            emit({
              type: "item-updated",
              ...ref,
              nativeRef: `${agentRef}-grep`,
              status: "done",
              payload: { result: "12 files" },
            }),
          () =>
            emit({
              type: "item-updated",
              ...ref,
              nativeRef: agentRef,
              status: "done",
              payload: {
                result: "Tests are in *.test.ts files beside the code.",
                inputTokens: 18_200,
                cachedTokens: 15_000,
                contextUsed: 18_600,
                contextWindow: 200_000,
                outputTokens: 640,
                toolUses: 1,
              },
            }),
        );
      }
      steps.push(...textSteps(ref, nativeRef, reply, !fail && script !== "hang"));
      if (script === "limit" && resetAt !== undefined) {
        steps.push(
          () =>
            emit({
              type: "limits-updated",
              ...ref,
              limits: [
                { id: "five_hour", windowMinutes: 300, usedPercent: 100, exceeded: true, resetAt },
              ],
            }),
          () =>
            emit({
              type: "turn-updated",
              phase: "failed",
              ...ref,
              failure: {
                code: "usage_limit",
                message: "You've reached the replay provider's usage limit.",
                resetAt,
              },
              nativeTurnRef: turnRef(),
            }),
        );
      } else if (fail) {
        steps.push(() =>
          emit({
            type: "turn-updated",
            phase: "failed",
            ...ref,
            failure: { code: "provider_error", message: "The replay provider failed on purpose." },
            nativeTurnRef: turnRef(),
          }),
        );
      } else if (script === "hang") {
        // Goes silent: no further output, and Stop is ignored (S13b).
      } else if (script === "ask") {
        const askRef = `${tag}-ask`;
        const command = "git status --short";
        steps.push(
          () =>
            emit({
              type: "item-updated",
              ...ref,
              nativeRef: `${tag}-cmd`,
              kind: "command",
              status: "running",
              payload: { command, output: "" },
            }),
          () => {
            pendingAsk = {
              nativeRef: askRef,
              resume: (answer) => {
                const approved = "optionId" in answer && answer.optionId !== "deny";
                play(
                  [
                    () =>
                      emit({
                        type: "item-updated",
                        ...ref,
                        nativeRef: `${tag}-cmd`,
                        status: approved ? "done" : "failed",
                        payload: approved
                          ? { output: " M README.md\n?? notes/\n", exitCode: 0 }
                          : { output: "Declined by the user.", exitCode: null },
                      }),
                    ...textSteps(
                      ref,
                      `${tag}-after`,
                      approved
                        ? "Approved. The working tree has one modified file and one new folder."
                        : "Understood, I will not run it.",
                      true,
                    ),
                    endTurn(ref),
                  ],
                  chunkDelayMs,
                );
              },
            };
            emit({
              type: "ask-opened",
              ...ref,
              nativeRef: askRef,
              kind: "approval",
              prompt: "Run a command?",
              detail: { toolName: "Bash", command },
              options: [
                { id: "allow", label: "Allow", tone: "approve" },
                { id: "allow-session", label: "Allow for this session", tone: "approve-always" },
                { id: "deny", label: "Deny", tone: "deny" },
              ],
              questions: [],
            });
          },
        );
      } else {
        steps.push(endTurn(ref));
      }
      play(steps, startDelayMs);
    },
    async interrupt(turn) {
      if (current?.script === "hang") return;
      for (const cancel of timers) cancel();
      timers = [];
      pendingAsk = null;
      if (current) current.ended = true;
      emit({
        type: "turn-updated",
        phase: "failed",
        ...turn,
        failure: { code: "cancelled", message: "Stopped." },
        nativeTurnRef: turnRef(),
      });
    },
    async steer(turn, message) {
      // The agent reads a steer a moment later, if the turn is still going by then.
      timers.push(
        scheduler.setTimeout(() => {
          if (!current || current.ended || current.ref.runId !== turn.runId) return;
          emit({
            type: "steer-updated",
            ...turn,
            messageId: message.messageId,
            state: "delivered",
          });
        }, chunkDelayMs * 3),
      );
    },
    async respond(nativeRef, answer) {
      if (pendingAsk?.nativeRef !== nativeRef) return;
      const { resume } = pendingAsk;
      pendingAsk = null;
      resume(answer);
    },
    async kill() {
      await agent?.kill();
      exit("killed");
    },
    async close() {
      listeners.clear();
      await agent?.kill();
      exit("closed");
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    onExit(listener) {
      exitListeners.add(listener);
      return () => exitListeners.delete(listener);
    },
  };
}
