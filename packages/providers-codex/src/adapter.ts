import {
  type AskAnswer,
  type AskOption,
  type AskQuestion,
  type ModelSpeed,
  type RuntimeMode,
  STANDARD_SPEED,
  type UsageLimit,
} from "@codeforge/contracts";
import {
  type AdapterEvent,
  type Capabilities,
  JobError,
  type KeepImage,
  type ProviderAdapter,
  type ProviderSession,
  type TurnAttachment,
  type TurnRef,
  withFileList,
} from "@codeforge/core";
import {
  createRpc,
  type Logger,
  type Rpc,
  type RpcChild,
  RpcClosed,
  RpcError,
  type RpcId,
} from "@codeforge/shared";

/** A spawned app-server process, as the server lends it. */
export type CodexChild = RpcChild;

const rpcFor = (child: CodexChild, logger: Logger): Rpc =>
  createRpc(child, logger, { name: "codex", versionField: false });

import { codexLimits, createCodexTranslator, unaskedAnswer } from "./translate.ts";

/** Host abilities the server lends the adapter; the adapter never reaches the OS itself. */
export interface CodexHost {
  /** The native `codex` executable (never a .cmd shim). */
  executablePath: string;
  /** The child environment: the server's own, cleaned, plus this account's CODEX_HOME. */
  env: Record<string, string | undefined>;
  spawn(options: {
    args: string[];
    cwd: string;
    env: Record<string, string | undefined>;
  }): CodexChild;
  killTree(pid: number): Promise<void>;
  logger: Logger;
  /**
   * Copies the conversation's rollout into this account's `CODEX_HOME` when another account of
   * the provider holds a newer copy (decision 263). Codex then finds it there by its id.
   */
  carryConversation?(threadId: string): Promise<unknown>;
  /** Keeps a copy of an image Codex reports, for the thread to show (decision 329). */
  keepImage?: KeepImage;
  /** CodeForge's version, sent in the handshake. */
  clientVersion: string;
}

/**
 * Codex enforces these itself (05 rule 2). Supervised and auto-edit are close, not exact: Codex
 * runs commands it judges safe and read-only without asking (notes/decisions.md).
 */
const POLICY: Record<
  RuntimeMode,
  { approvalPolicy: string; sandbox: string; sandboxPolicy: Record<string, unknown> }
> = {
  supervised: {
    approvalPolicy: "untrusted",
    sandbox: "read-only",
    sandboxPolicy: { type: "readOnly", networkAccess: false },
  },
  "auto-edit": {
    approvalPolicy: "untrusted",
    sandbox: "workspace-write",
    sandboxPolicy: {
      type: "workspaceWrite",
      writableRoots: [],
      networkAccess: false,
      excludeTmpdirEnvVar: false,
      excludeSlashTmp: false,
    },
  },
  "full-access": {
    approvalPolicy: "never",
    sandbox: "danger-full-access",
    sandboxPolicy: { type: "dangerFullAccess" },
  },
};

const capabilities: Capabilities = {
  resume: true,
  // Codex shows the message among the turn's items once it has it (decision 336).
  steer: true,
  // `thread/fork` through a given turn: an absolute rollback of the conversation.
  rollback: "conversation",
  runtimeModes: ["supervised", "auto-edit", "full-access"],
  liveModelChange: true,
  usage: true,
  // Images as `localImage`; other files by their path in the data directory.
  attachments: { images: true, files: true },
};

/** A message as Codex takes it: its text with the files' paths, then its images by path. */
const userInput = (
  text: string,
  attachments: readonly TurnAttachment[] = [],
): [{ type: "text"; text: string; text_elements: [] }, ...{ type: string; path: string }[]] => [
  {
    type: "text",
    text: withFileList(
      text,
      attachments.filter((a) => a.kind === "file"),
    ),
    text_elements: [],
  },
  ...attachments
    .filter((a) => a.kind === "image")
    .map((a) => ({ type: "localImage", path: a.path })),
];

const HANDSHAKE_TIMEOUT_MS = 30_000;

const APPROVE: AskOption[] = [
  { id: "accept", label: "Allow", tone: "approve" },
  { id: "acceptForSession", label: "Allow for this session", tone: "approve-always" },
  { id: "decline", label: "Deny", tone: "deny" },
];

async function start(host: CodexHost, cwd: string): Promise<{ rpc: Rpc; child: CodexChild }> {
  const child = host.spawn({ args: ["app-server"], cwd, env: host.env });
  const rpc = rpcFor(child, host.logger);
  try {
    await rpc.request(
      "initialize",
      {
        clientInfo: { name: "codeforge", title: "CodeForge", version: host.clientVersion },
        capabilities: { experimentalApi: false },
      },
      HANDSHAKE_TIMEOUT_MS,
    );
  } catch (error) {
    // An exit before the handshake reports the reason and stderr, not a broken pipe (05).
    const tail = rpc.stderrTail();
    if (child.pid !== null) void host.killTree(child.pid).catch(() => {});
    throw new Error(
      `Codex did not start (${error instanceof Error ? error.message : String(error)})${tail ? `: ${tail}` : ""}`,
    );
  }
  rpc.notify("initialized");
  return { rpc, child };
}

/** Codex's word for its ordinary speed in a request, where the models' lists have the others. */
const STANDARD_TIER = "default";
/** The config's older word for the tier the models list as `priority`. */
const FAST_TIER = "fast";

/** Read as a folder's instructions when it has no AGENTS.md (decision 346). */
const CLAUDE_FILE = "CLAUDE.md";

/**
 * What the user set in Codex's own config, as it applies in a folder: the model, its effort, the
 * speed, and the files that stand in for a missing AGENTS.md (null when it could not be read).
 */
interface OwnConfig {
  model: string | null;
  effort: string | null;
  tier: string | null;
  docFallbacks: string[] | null;
}

async function configured(host: CodexHost, rpc: Rpc, cwd: string): Promise<OwnConfig> {
  try {
    const { config } = await rpc.request<{
      config?: {
        model?: string | null;
        model_reasoning_effort?: string | null;
        service_tier?: string | null;
        project_doc_fallback_filenames?: string[] | null;
      };
    }>("config/read", { includeLayers: false, cwd });
    const tier = config?.service_tier || null;
    return {
      model: config?.model || null,
      effort: config?.model_reasoning_effort || null,
      tier: tier === FAST_TIER ? "priority" : tier,
      docFallbacks: config?.project_doc_fallback_filenames ?? [],
    };
  } catch (error) {
    if (!(error instanceof RpcError)) throw error;
    host.logger.warn("codex config could not be read", { message: error.message });
    return { model: null, effort: null, tier: null, docFallbacks: null };
  }
}

async function stop(host: CodexHost, rpc: Rpc, child: CodexChild): Promise<void> {
  child.end();
  const exited = await Promise.race([
    rpc.closed.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);
  if (!exited && child.pid !== null) await host.killTree(child.pid).catch(() => {});
}

export interface CodexProbe {
  version: string | null;
  account: { type: string; identity: string | null } | null;
  requiresAuth: boolean;
  models: {
    id: string;
    label: string;
    isDefault: boolean;
    efforts: string[];
    defaultEffort: string | null;
    speeds?: ModelSpeed[];
    defaultSpeed?: string;
  }[];
}

/** The models Codex offers, with the defaults the user's own config gives them. */
async function listModels(rpc: Rpc, own: OwnConfig): Promise<CodexProbe["models"]> {
  const models: CodexProbe["models"] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    const list: {
      data: {
        id: string;
        displayName?: string;
        hidden?: boolean;
        isDefault?: boolean;
        supportedReasoningEfforts?: { reasoningEffort: string }[];
        defaultReasoningEffort?: string;
        serviceTiers?: { id: string; name: string; description?: string }[];
        defaultServiceTier?: string | null;
      }[];
      nextCursor: string | null;
    } = await rpc.request("model/list", { cursor, includeHidden: false });
    for (const m of list.data) {
      if (m.hidden) continue;
      const speeds = (m.serviceTiers ?? []).map((s) => ({
        id: s.id,
        label: s.name,
        description: s.description ?? "",
      }));
      const efforts = (m.supportedReasoningEfforts ?? []).map((e) => e.reasoningEffort);
      const tier = own.tier ?? m.defaultServiceTier;
      models.push({
        id: m.id,
        label: m.displayName || m.id,
        isDefault: m.isDefault === true,
        efforts,
        // The config's effort applies to every model that takes it (decision 350).
        defaultEffort:
          own.effort && efforts.includes(own.effort)
            ? own.effort
            : (m.defaultReasoningEffort ?? null),
        ...(speeds.length > 0
          ? { speeds, defaultSpeed: speeds.find((s) => s.id === tier)?.id ?? STANDARD_SPEED }
          : {}),
      });
    }
    cursor = list.nextCursor;
    if (!cursor) break;
  }
  // With no model chosen Codex runs the config's, whatever its list marks as the default.
  if (models.some((m) => m.id === own.model)) {
    for (const m of models) m.isDefault = m.id === own.model;
  }
  return models;
}

/**
 * A passive check (05 rule 4): handshake, sign-in state and the model list. No thread starts, so
 * no tool servers, hooks or login flows run.
 */
export async function probeCodex(host: CodexHost, cwd: string): Promise<CodexProbe> {
  const child = host.spawn({ args: ["app-server"], cwd, env: host.env });
  const rpc = rpcFor(child, host.logger);
  try {
    const init = await rpc.request<{ userAgent?: string }>(
      "initialize",
      {
        clientInfo: { name: "codeforge", title: "CodeForge", version: host.clientVersion },
        capabilities: { experimentalApi: false },
      },
      HANDSHAKE_TIMEOUT_MS,
    );
    rpc.notify("initialized");
    const version = init.userAgent?.match(/\/(\d+\.\d+\.\d+)/)?.[1] ?? null;
    const account = await rpc.request<{
      account: { type: string; email?: string | null; planType?: string } | null;
      requiresOpenaiAuth: boolean;
    }>("account/read", { refreshToken: false });
    const own = await configured(host, rpc, cwd);
    const models = await listModels(rpc, own);
    const a = account.account;
    return {
      version,
      account: a
        ? {
            type: a.type,
            identity: a.email ?? (a.planType ? `${a.type} (${a.planType})` : a.type),
          }
        : null,
      requiresAuth: account.requiresOpenaiAuth,
      models,
    };
  } finally {
    await stop(host, rpc, child);
  }
}

/**
 * The account's usage windows between turns (decision 265): a handshake and
 * `account/rateLimits/read`, without the reset-credit lookup. No thread starts (05 rule 4).
 */
export async function readCodexLimits(host: CodexHost, cwd: string): Promise<UsageLimit[]> {
  const child = host.spawn({ args: ["app-server"], cwd, env: host.env });
  const rpc = rpcFor(child, host.logger);
  try {
    await rpc.request(
      "initialize",
      {
        clientInfo: { name: "codeforge", title: "CodeForge", version: host.clientVersion },
        capabilities: { experimentalApi: false },
      },
      HANDSHAKE_TIMEOUT_MS,
    );
    rpc.notify("initialized");
    const read = await rpc.request<{ rateLimits?: unknown }>("account/rateLimits/read", {
      excludeResetCreditDetails: true,
    });
    return codexLimits(read.rateLimits);
  } finally {
    await stop(host, rpc, child);
  }
}

/** Codex turn refs name their thread: "<thread id>/<turn id>" (a fork has new ids). */
const splitTurnRef = (ref: string) => {
  const slash = ref.indexOf("/");
  return slash > 0 ? { thread: ref.slice(0, slash), turn: ref.slice(slash + 1) } : null;
};

export function createCodexAdapter(host: CodexHost): ProviderAdapter {
  /** A carry that fails leaves the account's own copy, or none, to decide (05 rule 15). */
  const carry = async (threadId: string) => {
    await host.carryConversation?.(threadId).catch((error: unknown) => {
      host.logger.warn("the conversation could not be carried from another account", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };
  return {
    kind: "codex",
    capabilities,
    async rollbackConversation({ cwd, resumeRef, toTurnRef }) {
      const target = splitTurnRef(toTurnRef) ?? { thread: resumeRef, turn: toTurnRef };
      await carry(target.thread);
      const { rpc, child } = await start(host, cwd);
      try {
        // Forks through the kept turn, inclusive; the original thread stays as it was.
        const fork = await rpc.request<{ thread: { id: string } }>("thread/fork", {
          threadId: target.thread,
          lastTurnId: target.turn,
          cwd,
          approvalsReviewer: "user",
          excludeTurns: true,
        });
        host.logger.info("codex thread forked for rollback", { to: fork.thread.id });
        return fork.thread.id;
      } finally {
        await stop(host, rpc, child);
      }
    },
    async openSession({ sessionId, cwd, runtimeMode, resumeRef, modelSelection, toolServer }) {
      const { rpc, child } = await start(host, cwd);
      const translator = createCodexTranslator(host.keepImage);
      const listeners = new Set<(event: AdapterEvent) => void>();
      const exitListeners = new Set<(reason: string) => void>();
      const asks = new Map<
        string,
        { id: RpcId; method: string; params: Record<string, unknown> }
      >();
      let exited = false;
      let reported = false;
      let interruptWanted = false;
      // The thread's mode now, and the one Codex enforces: its policy changes only with a turn.
      let currentMode = runtimeMode;
      let enforcedMode = runtimeMode;

      const emit = (events: AdapterEvent[]) => {
        if (exited) return;
        for (const event of events) {
          // Turn refs name their thread so a later rollback can fork it (decision 68).
          const out =
            event.type === "turn-updated" && "nativeTurnRef" in event && event.nativeTurnRef
              ? { ...event, nativeTurnRef: `${threadId}/${event.nativeTurnRef}` }
              : event;
          for (const listener of listeners) listener(out);
        }
      };

      const policy = POLICY[runtimeMode];
      const config: Record<string, unknown> = {};
      const base = {
        cwd,
        approvalPolicy: policy.approvalPolicy,
        sandbox: policy.sandbox,
        approvalsReviewer: "user",
        ...(modelSelection?.model ? { model: modelSelection.model } : {}),
        config,
      };
      // CodeForge's own tools for this thread (M8), next to the user's configured servers.
      if (toolServer) {
        config[`mcp_servers.${toolServer.name}`] = {
          url: toolServer.url,
          http_headers: toolServer.headers,
          enabled_tools: [...toolServer.tools],
        };
      }
      let threadId: string;
      let resumeLost = false;
      // The speed (decision 331). Codex keeps a thread's last one and brings it back on resume, so
      // only a new thread may leave it out: there Codex applies the user's own config.
      let ownTier: string | null = null;
      const tierOf = (speed: string | null | undefined) =>
        speed ? (speed === STANDARD_SPEED ? STANDARD_TIER : speed) : (ownTier ?? STANDARD_TIER);
      const chosen = modelSelection?.speed;
      let currentTier = STANDARD_TIER;
      // The effort (decision 350). Codex keeps the last one it was sent, through a resume too, so
      // once it holds one, going back to the default means sending the default's own level.
      let own: OwnConfig | null = null;
      let runningModel = modelSelection?.model ?? null;
      let heldEffort: string | null = null;
      let models: CodexProbe["models"] | null = null;
      const defaultEffort = async (): Promise<string | null> => {
        if (!own) return null;
        try {
          models ??= await listModels(rpc, own);
        } catch (error) {
          if (!(error instanceof RpcError)) throw error;
          host.logger.warn("codex models could not be read", { message: error.message });
          return own.effort;
        }
        const model = models.find((m) => (runningModel ? m.id === runningModel : m.isDefault));
        return model?.defaultEffort ?? null;
      };
      const startFresh = async () => {
        const started = await rpc.request<{
          thread: { id: string };
          model?: string;
          serviceTier?: string | null;
        }>("thread/start", chosen ? { ...base, serviceTier: tierOf(chosen) } : base);
        runningModel = started.model ?? runningModel;
        currentTier = started.serviceTier ?? (chosen ? tierOf(chosen) : STANDARD_TIER);
        if (!chosen) ownTier = currentTier;
        return started.thread.id;
      };
      try {
        own = await configured(host, rpc, cwd);
        ownTier = own.tier;
        // After the user's own names; unknown ones are not replaced.
        if (own.docFallbacks) {
          config.project_doc_fallback_filenames = [...new Set([...own.docFallbacks, CLAUDE_FILE])];
        }
        currentTier = tierOf(chosen);
        if (resumeRef) {
          await carry(resumeRef);
          try {
            const open = (method: "thread/resume" | "thread/fork") =>
              rpc.request<{
                thread: { id: string };
                model?: string;
                reasoningEffort?: string | null;
              }>(method, {
                // By id alone: Codex refuses `path` without its experimental API (decision 352),
                // and finds a carried file by its id without having indexed it.
                threadId: resumeRef,
                ...base,
                serviceTier: currentTier,
                excludeTurns: true,
              });
            const resumed = await open("thread/resume").catch(async (error: unknown) => {
              if (!(error instanceof RpcError) || !/active writer/i.test(error.message))
                throw error;
              // One program at a time may write to a Codex conversation, and the Codex app keeps
              // the ones it has loaded, idle or not. The thread goes on in a fork, which has the
              // whole history and leaves the original to that app (decision 355).
              const fork = await open("thread/fork").catch((reason: unknown) => {
                host.logger.warn("a conversation open in another app could not be forked", {
                  error: reason instanceof Error ? reason.message : String(reason),
                });
                throw new JobError("conversation_in_use", error.message);
              });
              host.logger.info("codex conversation is open in another app; going on in a fork", {
                from: resumeRef,
                to: fork.thread.id,
              });
              return fork;
            });
            threadId = resumed.thread.id;
            runningModel = resumed.model ?? runningModel;
            heldEffort = resumed.reasoningEffort ?? null;
          } catch (error) {
            // A conversation that no longer exists starts fresh; a transient failure keeps the ref
            // (05 rule 15): only "not found" style errors fall through.
            if (
              !(error instanceof RpcError) ||
              !/not found|no rollout|unknown thread/i.test(error.message)
            ) {
              throw error;
            }
            host.logger.warn("codex resume failed; starting fresh", { message: error.message });
            resumeLost = true;
            threadId = await startFresh();
          }
        } else {
          threadId = await startFresh();
        }
      } catch (error) {
        await stop(host, rpc, child);
        throw error;
      }

      const finishExit = (reason: string) => {
        if (exited) return;
        const tail = rpc.stderrTail();
        emit(
          translator.fail(
            interruptWanted
              ? { code: "cancelled", message: "Stopped." }
              : {
                  code: "process_lost",
                  message: `Codex stopped unexpectedly (${reason})${tail ? `: ${tail}` : ""}`,
                },
          ),
        );
        exited = true;
        for (const listener of exitListeners) listener(reason);
        exitListeners.clear();
      };
      void rpc.closed.then(finishExit);

      /** The thread a message names when it is not this session's own: a subagent's, or unknown. */
      const otherThread = (params: Record<string, unknown>) =>
        typeof params.threadId === "string" && params.threadId !== threadId
          ? params.threadId
          : undefined;

      /**
       * Codex withdraws the main agent's asks as its turn ends. A subagent works in a turn of its
       * own, so what it still asks is refused here: nobody can answer it any more.
       */
      const refuseAgentAsks = () => {
        for (const [key, ask] of asks) {
          if (!otherThread(ask.params)) continue;
          asks.delete(key);
          rpc.respondError(ask.id, -32603, "The turn ended before this was answered.");
        }
      };

      rpc.onNotification((method, params) => {
        // Whichever thread asked: request ids are the connection's.
        if (method === "serverRequest/resolved") {
          const key = String(params.requestId);
          const ask = asks.get(key);
          const ref = translator.activeTurn;
          if (ask && ref) {
            asks.delete(key);
            emit([{ type: "ask-resolved", ...ref, nativeRef: key, resolution: "withdrawn" }]);
          }
          return;
        }
        const other = otherThread(params);
        emit(
          other
            ? translator.agentNotification(other, method, params)
            : translator.notification(method, params),
        );
        if (!translator.activeTurn) refuseAgentAsks();
      });

      rpc.onRequest((id, method, params) => {
        const ref = translator.activeTurn;
        const other = otherThread(params);
        const agent = other ? translator.agentAtWork(other) : null;
        if ((other && !agent) || !ref) {
          // Neither ours nor a subagent's, or no turn to attach it to: refuse so the agent is
          // never left waiting.
          rpc.respondError(id, -32603, "No active CodeForge turn for this request.");
          return;
        }
        const own = unaskedAnswer(currentMode, enforcedMode, method, params);
        if (own) {
          rpc.respond(id, own);
          return;
        }
        const nativeRef = String(id);
        const reason = typeof params.reason === "string" ? params.reason : undefined;
        let ask: Omit<
          Extract<AdapterEvent, { type: "ask-opened" }>,
          keyof TurnRef | "type"
        > | null = null;
        switch (method) {
          case "item/commandExecution/requestApproval": {
            const command = typeof params.command === "string" ? params.command : "";
            ask = {
              nativeRef,
              kind: "approval",
              prompt: reason ?? "Run a command?",
              detail: {
                toolName: "Shell",
                ...(command ? { command } : {}),
                ...(typeof params.cwd === "string" ? { path: params.cwd } : {}),
              },
              options: APPROVE,
              questions: [],
            };
            break;
          }
          case "item/fileChange/requestApproval": {
            const preview = translator.fileChangePreview(String(params.itemId), other);
            ask = {
              nativeRef,
              kind: "approval",
              prompt: reason ?? "Apply these file changes?",
              detail: { toolName: "Edit", ...(preview ? { preview } : {}) },
              options: APPROVE,
              questions: [],
            };
            break;
          }
          case "item/permissions/requestApproval":
            ask = {
              nativeRef,
              kind: "approval",
              prompt: reason ?? "Grant extra permissions for this turn?",
              detail: {
                toolName: "Permissions",
                preview: JSON.stringify(params.permissions, null, 2),
              },
              options: [
                { id: "grant", label: "Allow for this turn", tone: "approve" },
                { id: "deny", label: "Deny", tone: "deny" },
              ],
              questions: [],
            };
            break;
          case "item/tool/requestUserInput": {
            const questions: AskQuestion[] = (
              Array.isArray(params.questions) ? params.questions : []
            )
              .filter((q): q is Record<string, unknown> => typeof q === "object" && q !== null)
              .map((q) => ({
                question: String(q.question ?? ""),
                header: String(q.header ?? ""),
                multiSelect: false,
                options: (Array.isArray(q.options) ? q.options : []).map((o) => ({
                  label: String((o as Record<string, unknown>).label ?? ""),
                  description: String((o as Record<string, unknown>).description ?? ""),
                })),
                allowOther: q.isOther === true || !Array.isArray(q.options),
              }));
            ask = {
              nativeRef,
              kind: "question",
              prompt: "The agent has a question.",
              detail: {},
              options: [],
              questions,
            };
            break;
          }
          case "mcpServer/elicitation/request":
            ask = {
              nativeRef,
              kind: "approval",
              prompt: String(params.message ?? "A tool server asks for input."),
              detail: { toolName: String(params.serverName ?? "Tool server") },
              options: [
                { id: "decline", label: "Decline", tone: "deny" },
                { id: "cancel", label: "Cancel", tone: "neutral" },
              ],
              questions: [],
            };
            break;
          default:
            host.logger.warn("codex: unsupported server request", { method });
            rpc.respondError(id, -32601, `CodeForge does not handle ${method}.`);
            return;
        }
        asks.set(nativeRef, { id, method, params });
        const detail = agent?.label ? { ...ask.detail, agent: agent.label } : ask.detail;
        emit([{ type: "ask-opened", ...ref, ...ask, detail }]);
      });

      const session: ProviderSession = {
        sessionId,
        resumeLost,
        async startTurn(input) {
          const ref: TurnRef = { runId: input.runId, attempt: input.attempt };
          translator.beginTurn(ref);
          interruptWanted = false;
          if (!reported) {
            reported = true;
            emit([{ type: "session-updated", ...ref, nativeSessionId: threadId }]);
          }
          const mode = input.runtimeMode ?? currentMode;
          const modeChanged = mode !== enforcedMode;
          currentMode = mode;
          enforcedMode = mode;
          const selection = input.modelSelection;
          const tier = selection ? tierOf(selection.speed) : currentTier;
          try {
            if (selection?.model) runningModel = selection.model;
            let effort = selection?.effort ?? null;
            if (selection && !effort && heldEffort) {
              const level = await defaultEffort();
              if (level !== heldEffort) effort = level;
            }
            const response = await rpc.request<{ turn: { id: string } }>("turn/start", {
              threadId,
              input: userInput(input.text, input.attachments),
              ...(selection?.model ? { model: selection.model } : {}),
              ...(effort ? { effort } : {}),
              ...(tier !== currentTier ? { serviceTier: tier } : {}),
              ...(modeChanged
                ? {
                    approvalPolicy: POLICY[mode].approvalPolicy,
                    sandboxPolicy: POLICY[mode].sandboxPolicy,
                  }
                : {}),
            });
            currentTier = tier;
            if (effort) heldEffort = effort;
            if (!translator.codexTurnId) translator.setCodexTurnId(response.turn.id);
            if (interruptWanted) {
              await rpc.request("turn/interrupt", { threadId, turnId: response.turn.id });
            }
          } catch (error) {
            if (error instanceof RpcClosed) return; // the exit path settles the turn
            emit(
              translator.fail({
                code: "provider_error",
                message: error instanceof Error ? error.message : String(error),
              }),
            );
          }
        },
        async applyMode({ runtimeMode: mode }) {
          currentMode = mode;
        },
        async interrupt() {
          interruptWanted = true;
          const turnId = translator.codexTurnId;
          if (turnId) await rpc.request("turn/interrupt", { threadId, turnId });
        },
        async respond(nativeRef, answer: AskAnswer) {
          const ask = asks.get(nativeRef);
          if (!ask) return;
          asks.delete(nativeRef);
          const declined = "decline" in answer;
          switch (ask.method) {
            case "item/commandExecution/requestApproval":
            case "item/fileChange/requestApproval":
              rpc.respond(ask.id, {
                decision: declined ? "decline" : "optionId" in answer ? answer.optionId : "decline",
              });
              return;
            case "item/permissions/requestApproval": {
              const grant = !declined && "optionId" in answer && answer.optionId === "grant";
              const requested = (ask.params.permissions ?? {}) as Record<string, unknown>;
              rpc.respond(ask.id, {
                permissions: grant
                  ? Object.fromEntries(Object.entries(requested).filter(([, v]) => v !== null))
                  : {},
                scope: "turn",
              });
              return;
            }
            case "item/tool/requestUserInput": {
              const questions = (
                Array.isArray(ask.params.questions) ? ask.params.questions : []
              ) as {
                id: string;
                question: string;
              }[];
              const given = "answers" in answer ? answer.answers : {};
              rpc.respond(ask.id, {
                answers: Object.fromEntries(
                  questions.map((q) => [
                    q.id,
                    { answers: given[q.question] ? [given[q.question]] : [] },
                  ]),
                ),
              });
              return;
            }
            case "mcpServer/elicitation/request":
              rpc.respond(ask.id, {
                action: !declined && "optionId" in answer ? answer.optionId : "decline",
                content: null,
                _meta: null,
              });
              return;
          }
        },
        async steer(turn, { messageId, text, attachments }) {
          const active = translator.activeTurn;
          const turnId = translator.codexTurnId;
          if (active?.runId !== turn.runId || active.attempt !== turn.attempt || !turnId) {
            throw new Error("The turn has ended.");
          }
          const input = userInput(text, attachments);
          translator.expectSteer(messageId, input[0].text);
          try {
            // Refused when the turn has ended or cannot be steered (a review, a compaction): the
            // message stays pending and is queued when the turn ends.
            await rpc.request("turn/steer", {
              threadId,
              expectedTurnId: turnId,
              clientUserMessageId: messageId,
              input,
            });
          } catch (error) {
            translator.forgetSteer(messageId);
            throw error;
          }
        },
        backgroundWork: () => translator.backgroundWork,
        async kill() {
          interruptWanted = true;
          emit(translator.endLate());
          if (child.pid !== null) await host.killTree(child.pid);
        },
        async close() {
          emit(translator.endLate());
          listeners.clear();
          await stop(host, rpc, child);
        },
        onEvent(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onExit(listener) {
          if (exited) {
            listener("exited");
            return () => {};
          }
          exitListeners.add(listener);
          return () => exitListeners.delete(listener);
        },
      };
      return session;
    },
  };
}
