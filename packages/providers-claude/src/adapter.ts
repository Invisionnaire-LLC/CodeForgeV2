import {
  forkSession,
  type Options,
  query,
  type SDKUserMessage,
  type SpawnedProcess,
  type SpawnOptions,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  AskAnswer,
  CatalogModel,
  Connector,
  ConnectorStatus,
  ConnectorsOff,
  RuntimeMode,
  ThreadId,
} from "@codeforge/contracts";
import {
  type AdapterEvent,
  type Capabilities,
  type LocalMcpConfig,
  type ProviderAdapter,
  type ProviderSession,
  type TurnAttachment,
  type TurnRef,
  withFileList,
} from "@codeforge/core";
import type { Logger } from "@codeforge/shared";
import { connectorSettings, connectorsFrom, watchConnectors } from "./connectors.ts";
import { createSteering } from "./steering.ts";
import {
  type AgentTokens,
  allowedUnasked,
  createTranslator,
  type PermissionRequest,
  type PermissionResult,
  permissionResult,
} from "./translate.ts";

/** One line of a recorded fixture: everything that crossed the adapter boundary, in order. */
export type FixtureEntry =
  | { t: "turn"; text: string }
  | { t: "msg"; m: unknown }
  | { t: "perm"; r: PermissionRequest }
  | { t: "answer"; ref: string; a: AskAnswer }
  | { t: "interrupt" }
  | { t: "exit"; reason: string };

/** Host abilities the server lends the adapter; the adapter never reaches the OS itself. */
export interface ClaudeHost {
  /** The user's installed `claude` executable. */
  executablePath: string;
  /** The child environment, already cleaned of other accounts' and CodeForge's own variables. */
  env: Record<string, string | undefined>;
  spawn(options: SpawnOptions): SpawnedProcess;
  /** Kills a spawned process and every process it started. */
  killTree(pid: number): Promise<void>;
  logger: Logger;
  /** An attached image's bytes as base64 (the adapter never reads files itself). */
  readAttachment(path: string): Promise<string>;
  /** Tests replace the SDK's transcript fork. */
  forkSession?: typeof forkSession;
  /** Tests replace the SDK's query, so no CLI starts. */
  query?: typeof query;
  /**
   * Whether the account still has a stored conversation. False only when it is certainly gone;
   * a read error rejects, so the reference is kept for a later try (05 rule 15).
   */
  conversationExists?(nativeSessionId: string): Promise<boolean>;
  /**
   * Copies the conversation into this account's config folder when another account of the
   * provider holds a newer copy, so a thread moved between accounts continues it (decision 263).
   */
  carryConversation?(nativeSessionId: string): Promise<void>;
  /**
   * The running cost the CLI saved in a stored conversation, which it restores when it resumes
   * one; null when it saved none. Without it a resumed conversation's first turn is charged all
   * the conversation cost before.
   */
  restoredCost?(nativeSessionId: string): Promise<number | null>;
  /**
   * What a subagent spent, from the transcript the CLI names when it ends; `last` is its last
   * request's input and output together, which a whole transcript ends with (decision 333).
   */
  agentTokens?(transcript: string, last?: number): Promise<AgentTokens | null>;
  /** The account's connectors turned off, read when a session opens (decision 272). */
  connectorsOff?(): ConnectorsOff;
  /** Receives the claude.ai connectors a session lists, by name and state only. */
  reportConnectors?(list: Connector[]): void;
  /**
   * The account's turned-on local MCP servers with their full configuration, read when each
   * session opens (decision 280). They hold secrets: they go to the CLI and nowhere else.
   */
  localMcp?(threadId: ThreadId): Record<string, LocalMcpConfig>;
  /** A plugin folder holding this machine's skills, read when each session opens (decision 343). */
  skillsPlugin?(): string | null;
  /** The text of the CLAUDE.md files for a folder, read when a session opens (decision 345). */
  instructions?(cwd: string): string | null;
  /** Receives the state of the local servers a thread's session runs, by name. */
  reportLocalMcp?(list: { name: string; status: ConnectorStatus }[], threadId: ThreadId): void;
  /** Receives fixture entries when recording is on. */
  record?: ((session: { sessionId: string; cwd: string }, entry: FixtureEntry) => void) | undefined;
  /**
   * The model used when none is chosen, and for one-shot calls, in place of the CLI's own default
   * and `haiku`: a gateway account's first model, which the gateway knows (decision 292).
   */
  defaultModel?: string;
}

const capabilities: Capabilities = {
  // Resume continues the CLI's own conversation by its session id.
  resume: true,
  // The CLI says when a message sent mid-turn is taken up (`command_lifecycle`, decision 336).
  steer: true,
  // A rollback forks the CLI's transcript at the kept turn's last entry (forkSession).
  rollback: "conversation",
  runtimeModes: ["supervised", "auto-edit", "full-access"],
  liveModelChange: true,
  usage: true,
  // Images go inline; other files by their path in the data directory.
  attachments: { images: true, files: true },
  // A fork keeps the whole transcript, compacted parts included, so it can start before one.
  rollbackPastCompaction: true,
  oneShot: true,
};

/** CodeForge modes map one-to-one onto modes the CLI enforces itself (05 rule 2). */
const permissionModes: Record<RuntimeMode, NonNullable<Options["permissionMode"]>> = {
  supervised: "default",
  "auto-edit": "acceptEdits",
  "full-access": "bypassPermissions",
};

function createChannel<T>() {
  const items: T[] = [];
  let wake: (() => void) | null = null;
  let done = false;
  return {
    push(value: T) {
      items.push(value);
      wake?.();
    },
    end() {
      done = true;
      wake?.();
    },
    async *[Symbol.asyncIterator]() {
      while (true) {
        const next = items.shift();
        if (next !== undefined) {
          yield next;
          continue;
        }
        if (done) return;
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
        wake = null;
      }
    },
  };
}

const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const isEffort = (value: string): value is (typeof EFFORT_LEVELS)[number] =>
  (EFFORT_LEVELS as readonly string[]).includes(value);

let configLock: Promise<unknown> = Promise.resolve();

/**
 * The SDK's transcript helpers read the config folder from this process's environment, not from
 * a session's: point it at the account's folder while one runs, one at a time (05 rule 5).
 */
function withConfigDir<T>(dir: string | undefined, fn: () => Promise<T>): Promise<T> {
  const run = configLock.then(async () => {
    const before = process.env.CLAUDE_CONFIG_DIR;
    if (dir === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = dir;
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR;
      else process.env.CLAUDE_CONFIG_DIR = before;
    }
  });
  configLock = run.catch(() => {});
  return run;
}

const MODELS_TIMEOUT_MS = 30_000;

/**
 * The models the CLI offers this account, under their full names ("Opus 5.5"; decision 342). A
 * passive check (05 rule 4): the CLI lists them when it starts, and no message is ever sent.
 * The CLI's own "default" row is not a model: it marks the one it stands for.
 */
export async function probeClaudeModels(
  host: Pick<ClaudeHost, "executablePath" | "env" | "spawn" | "query">,
  cwd: string,
): Promise<CatalogModel[]> {
  const input = createChannel<SDKUserMessage>();
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = (host.query ?? query)({
      prompt: input,
      options: {
        cwd,
        pathToClaudeCodeExecutable: host.executablePath,
        env: host.env,
        spawnClaudeCodeProcess: (options) => host.spawn(options),
        tools: [],
        persistSession: false,
        // As in a session, so the default listed is the default a thread gets.
        settingSources: [],
        mcpServers: {},
        strictMcpConfig: true,
        plugins: [],
        hooks: {},
        abortController: abort,
      },
    });
    const listed = await Promise.race([
      call.supportedModels(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("The CLI did not list its models in time.")),
          MODELS_TIMEOUT_MS,
        );
      }),
    ]);
    const standard = listed.find((m) => m.value === "default")?.resolvedModel;
    const models = listed.filter((m) => m.value !== "default");
    const first = standard ? models.find((m) => m.resolvedModel === standard) : undefined;
    return models.map((m) => ({
      id: m.value,
      label: m.displayName || m.value,
      isDefault: m === first,
      efforts: m.supportsEffort ? (m.supportedEffortLevels ?? []) : [],
      defaultEffort: null,
    }));
  } finally {
    clearTimeout(timer);
    input.end();
    abort.abort();
  }
}

export function createClaudeAdapter(host: ClaudeHost): ProviderAdapter {
  const startQuery = host.query ?? query;
  /** Each open session's switch for its connectors (decision 272). */
  const liveConnectors = new Set<(off: ConnectorsOff) => Promise<void>>();
  /** Each open session's switch for its local MCP servers (decision 280). */
  const liveLocal = new Set<
    (on: (threadId: ThreadId) => Record<string, LocalMcpConfig>) => Promise<void>
  >();
  /** A carry that fails leaves the account's own copy, or none, to decide (05 rule 15). */
  const carry = async (id: string) => {
    await host.carryConversation?.(id).catch((error: unknown) => {
      host.logger.warn("the conversation could not be carried from another account", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  };
  return {
    kind: "claude",
    capabilities,
    async applyConnectors(off) {
      await Promise.all([...liveConnectors].map((apply) => apply(off)));
    },
    async applyLocalMcp(on) {
      await Promise.all([...liveLocal].map((apply) => apply(on)));
    },
    async rollbackConversation({ cwd, resumeRef, toTurnRef }) {
      // A fork keeps the original transcript intact and is addressed by an absolute entry id, so
      // a retried rollback never rewinds further (07).
      // The ref names the transcript the entry lives in (forks renumber entries).
      const slash = toTurnRef.indexOf("/");
      const source = slash > 0 ? toTurnRef.slice(0, slash) : resumeRef;
      const entry = slash > 0 ? toTurnRef.slice(slash + 1) : toTurnRef;
      const options = { dir: cwd, upToMessageId: entry };
      await carry(source);
      const fork = host.forkSession
        ? await host.forkSession(source, options)
        : await withConfigDir(host.env.CLAUDE_CONFIG_DIR, () => forkSession(source, options));
      host.logger.info("conversation forked for rollback", { from: resumeRef, to: fork.sessionId });
      return fork.sessionId;
    },
    /**
     * A one-shot call (05 rule 20): no tools, hooks, plugins, tool servers or saved transcript,
     * one turn, the account's own config folder. The small model keeps it quick and cheap.
     */
    async sideCall({ cwd, prompt, timeoutMs = 60_000 }) {
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), timeoutMs);
      try {
        const call = startQuery({
          prompt,
          options: {
            cwd,
            pathToClaudeCodeExecutable: host.executablePath,
            env: host.env,
            spawnClaudeCodeProcess: (options) => host.spawn(options),
            model: host.defaultModel ?? "haiku",
            tools: [],
            maxTurns: 1,
            persistSession: false,
            settingSources: [],
            mcpServers: {},
            strictMcpConfig: true,
            plugins: [],
            hooks: {},
            permissionMode: "default",
            abortController: abort,
          },
        });
        for await (const message of call) {
          if (message.type !== "result") continue;
          if (message.subtype === "success" && !message.is_error) return message.result;
          throw new Error(`The one-shot call failed (${message.subtype}).`);
        }
        throw new Error("The one-shot call ended without a result.");
      } finally {
        clearTimeout(timer);
      }
    },
    async openSession({
      sessionId,
      threadId,
      cwd,
      runtimeMode,
      resumeRef,
      modelSelection,
      toolServer,
    }): Promise<ProviderSession> {
      if (resumeRef !== undefined) await carry(resumeRef);
      // A conversation the account no longer has starts fresh; the core sends a summary (05 rule 15).
      const resumeLost =
        resumeRef !== undefined && host.conversationExists !== undefined
          ? !(await host.conversationExists(resumeRef))
          : false;
      const resume = resumeLost ? undefined : resumeRef;
      let currentModel = modelSelection?.model ?? null;
      let currentEffort = modelSelection?.effort ?? null;
      // The thread's mode now. The CLI's own mode can lag it in one case: bypass is granted when
      // the process starts, so one started below full access cannot enter it (decision 87).
      let currentMode = runtimeMode;
      const startedInFullAccess = runtimeMode === "full-access";
      // Unknown is not fatal: the turn's cost is then too high, and the turn still runs.
      const restoredCostUsd =
        resume !== undefined && host.restoredCost !== undefined
          ? await host.restoredCost(resume).catch((error: unknown) => {
              host.logger.warn("the conversation's saved cost could not be read", {
                error: error instanceof Error ? error.message : String(error),
              });
              return null;
            })
          : null;
      const translator = createTranslator({
        cwd,
        ...(restoredCostUsd === null ? {} : { restoredCostUsd }),
      });
      const listeners = new Set<(event: AdapterEvent) => void>();
      const exitListeners = new Set<(reason: string) => void>();
      const pending = new Map<
        string,
        { request: PermissionRequest; resolve(result: PermissionResult): void; ref: TurnRef | null }
      >();
      const input = createChannel<SDKUserMessage>();
      const abort = new AbortController();
      const stderrTail: string[] = [];
      let childPid: number | null = null;
      const record = (entry: FixtureEntry) => host.record?.({ sessionId, cwd }, entry);
      // The connectors this session runs without; the account may change them while it runs.
      let appliedOff: ConnectorsOff = host.connectorsOff?.() ?? { all: false, names: [] };
      const startSettings = connectorSettings(appliedOff);
      // The local MCP servers this session starts with; the account may change them while it runs.
      const startLocal = host.localMcp?.(threadId) ?? {};
      const skills = host.skillsPlugin?.() ?? null;
      const instructions = host.instructions?.(cwd) ?? null;
      let appliedLocal: Record<string, LocalMcpConfig> = startLocal;
      /** Servers added while the session runs, which the SDK replaces as a set. */
      const addedLocal: Record<string, LocalMcpConfig> = {};
      const mcpServers: Options["mcpServers"] = {
        ...(toolServer
          ? {
              [toolServer.name]: {
                type: "http" as const,
                url: toolServer.url,
                headers: toolServer.headers,
              },
            }
          : {}),
        ...startLocal,
      };
      const emit = (events: AdapterEvent[]) => {
        for (const event of events) for (const listener of listeners) listener(event);
      };

      const steering = createSteering({
        translator,
        emit,
        send: (uuid, content) =>
          input.push({
            type: "user",
            uuid,
            message: { role: "user", content },
            parent_tool_use_id: null,
          } as SDKUserMessage),
      });
      /** A message's content: its text with the files' paths, then its images inline. */
      const contentOf = async (text: string, attachments: readonly TurnAttachment[]) => {
        const body = withFileList(
          text,
          attachments.filter((a) => a.kind === "file"),
        );
        const images = attachments.filter((a) => a.kind === "image");
        if (images.length === 0) return body;
        return [
          { type: "text", text: body },
          ...(await Promise.all(
            images.map(async (img) => ({
              type: "image",
              source: {
                type: "base64",
                media_type: img.mime,
                data: await host.readAttachment(img.path),
              },
            })),
          )),
        ];
      };

      const withdrawPending = () => {
        for (const [nativeRef, p] of pending) {
          if (p.ref) emit([{ type: "ask-resolved", ...p.ref, nativeRef, resolution: "withdrawn" }]);
          p.resolve({ behavior: "deny", message: "Cancelled." });
        }
        pending.clear();
      };

      const session = startQuery({
        prompt: input,
        options: {
          cwd,
          pathToClaudeCodeExecutable: host.executablePath,
          env: host.env,
          spawnClaudeCodeProcess: (options) => {
            const child = host.spawn(options);
            childPid = (child as { pid?: number }).pid ?? null;
            return child;
          },
          ...(resume ? { resume } : {}),
          ...((currentModel ?? host.defaultModel)
            ? { model: currentModel ?? host.defaultModel }
            : {}),
          ...(currentEffort && isEffort(currentEffort) ? { effort: currentEffort } : {}),
          abortController: abort,
          includePartialMessages: true,
          // Claude Code's own prompt: without it the SDK sends a short one that, among other things,
          // does not say how to save a memory (decision 345).
          systemPrompt: {
            type: "preset",
            preset: "claude_code",
            ...(instructions ? { append: instructions } : {}),
          },
          // Never load the user's or project's settings implicitly (05); M5 lets an account opt in.
          settingSources: [],
          ...(Object.keys(startSettings).length > 0 ? { settings: startSettings } : {}),
          ...(skills ? { plugins: [{ type: "local" as const, path: skills }] } : {}),
          // The account's local servers ask before their tools run, like any other (decision 280).
          ...(Object.keys(mcpServers).length > 0 ? { mcpServers } : {}),
          // CodeForge's own tools act on this thread only, so they run without asking (M8).
          ...(toolServer
            ? { allowedTools: toolServer.tools.map((t) => `mcp__${toolServer.name}__${t}`) }
            : {}),
          permissionMode: permissionModes[runtimeMode],
          allowDangerouslySkipPermissions: runtimeMode === "full-access",
          stderr: (line) => {
            stderrTail.push(line);
            if (stderrTail.length > 20) stderrTail.shift();
          },
          canUseTool: (toolName, toolInput, opts) =>
            new Promise((resolve) => {
              // Full access chosen mid-turn on a process that cannot bypass: until the next turn
              // reopens it, the adapter allows what the CLI still asks about (decision 221).
              if (allowedUnasked(currentMode, toolName)) {
                resolve({ behavior: "allow", updatedInput: toolInput });
                return;
              }
              const request: PermissionRequest = {
                toolName,
                input: toolInput,
                toolUseID: opts.toolUseID,
                requestId: opts.requestId,
                title: opts.title,
                displayName: opts.displayName,
                description: opts.description,
                suggestions: opts.suggestions as Record<string, unknown>[] | undefined,
              };
              record({ t: "perm", r: request });
              // A subagent may ask after its turn ended, when nobody can be asked: refused, so it is
              // not left waiting for good (decision 357).
              if (!translator.activeTurn) {
                resolve({ behavior: "deny", message: "No turn is running to ask the user in." });
                return;
              }
              const { nativeRef, events } = translator.permission(request);
              pending.set(nativeRef, {
                request,
                resolve: resolve as (result: PermissionResult) => void,
                ref: translator.activeTurn,
              });
              opts.signal.addEventListener("abort", () => {
                const p = pending.get(nativeRef);
                if (!p) return;
                pending.delete(nativeRef);
                if (p.ref) {
                  emit([{ type: "ask-resolved", ...p.ref, nativeRef, resolution: "withdrawn" }]);
                }
                resolve({ behavior: "deny", message: "Cancelled." });
              });
              emit(events);
            }),
        },
      });

      // Who is signed in, for the run details of debug mode (decision 213); never needed to run.
      if (typeof session.accountInfo === "function") {
        void session.accountInfo().then(
          (info) => translator.setAccount(info),
          () => {},
        );
      }

      const { reportConnectors, reportLocalMcp } = host;
      const connectors = watchConnectors({
        read:
          (reportConnectors || reportLocalMcp) && typeof session.mcpServerStatus === "function"
            ? () => session.mcpServerStatus()
            : undefined,
        report: (list) => reportConnectors?.(list),
        allOff: () => appliedOff.all || !reportConnectors,
        localNames: () => new Set(Object.keys(appliedLocal)),
        ...(reportLocalMcp
          ? {
              reportLocal: (list: { name: string; status: ConnectorStatus }[]) =>
                reportLocalMcp(list, threadId),
            }
          : {}),
        logger: host.logger,
      });

      /**
       * Brings this session to the account's new off-list, connector by connector: all off and on
       * again go by name too, since the CLI's own switch for all of them is only read at start.
       */
      const switchConnectors = async (off: ConnectorsOff) => {
        if (typeof session.toggleMcpServer !== "function") return;
        try {
          let changes: [string, boolean][];
          if (off.all !== appliedOff.all) {
            const listed = connectorsFrom(await session.mcpServerStatus()).map((c) => c.name);
            changes = off.all
              ? listed.map((name) => [name, false])
              : listed.filter((name) => !off.names.includes(name)).map((name) => [name, true]);
          } else if (off.all) {
            changes = [];
          } else {
            const before = new Set(appliedOff.names);
            const after = new Set(off.names);
            changes = [...new Set([...before, ...after])]
              .filter((name) => before.has(name) !== after.has(name))
              .sort()
              .map((name) => [name, !after.has(name)]);
          }
          for (const [name, on] of changes) await session.toggleMcpServer(name, on);
          appliedOff = off;
        } catch (error) {
          host.logger.warn("connectors not switched in an open session", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };
      /**
       * Brings this session to the account's turned-on local servers: one it started with or added
       * is switched by name; a new one is added, with the others added earlier, as the SDK replaces
       * that set whole (decision 280).
       */
      const switchLocal = async (on: Record<string, LocalMcpConfig>) => {
        try {
          const names = [...new Set([...Object.keys(appliedLocal), ...Object.keys(on)])].sort();
          for (const name of names) {
            const wasOn = name in appliedLocal;
            const nowOn = name in on;
            if (wasOn === nowOn) continue;
            const config = on[name];
            if (nowOn && config && !(name in startLocal) && !(name in addedLocal)) {
              addedLocal[name] = config;
              await session.setMcpServers(addedLocal);
            } else {
              await session.toggleMcpServer(name, nowOn);
            }
          }
          appliedLocal = on;
        } catch (error) {
          host.logger.warn("local MCP servers not switched in an open session", {
            error: error instanceof Error ? error.message : String(error),
          });
        }
      };
      // One switch at a time, so two quick ones each start from where the last one left off.
      let switching: Promise<void> = Promise.resolve();
      const applyConnectors = (off: ConnectorsOff) => {
        switching = switching.then(() => switchConnectors(off));
        return switching;
      };
      const applyLocal = (on: (threadId: ThreadId) => Record<string, LocalMcpConfig>) => {
        switching = switching.then(() => switchLocal(on(threadId)));
        return switching;
      };
      liveConnectors.add(applyConnectors);
      liveLocal.add(applyLocal);
      const forget = () => {
        liveConnectors.delete(applyConnectors);
        liveLocal.delete(applyLocal);
        connectors.stop();
      };

      // Pump the SDK's message stream into normalized events until the process ends.
      void (async () => {
        let reason = "ended";
        try {
          for await (const message of session) {
            record({ t: "msg", m: message });
            if (steering.lifecycle(message)) continue;
            const ended = host.agentTokens ? translator.endedAgent(message) : null;
            if (ended) {
              const spent = await host.agentTokens?.(ended.transcript, ended.last);
              translator.agentSpent(ended.id, spent ?? null);
            }
            emit(steering.hold(message, translator.message(message)));
            if (message.type === "result") connectors.afterTurn();
          }
        } catch (error) {
          reason = error instanceof Error ? error.message : String(error);
          if (stderrTail.length > 0) reason += ` — ${stderrTail.slice(-3).join(" | ")}`;
          host.logger.warn("claude session ended with an error", { sessionId, error: reason });
        }
        record({ t: "exit", reason });
        forget();
        withdrawPending();
        steering.exit();
        emit(translator.exit(reason));
        for (const listener of exitListeners) listener(reason);
        exitListeners.clear();
      })();

      /** Moves the CLI to the thread's mode, where the CLI can take it. */
      const setMode = async (mode: RuntimeMode) => {
        if (mode === currentMode) return;
        if (mode !== "full-access" || startedInFullAccess) {
          await session.setPermissionMode(permissionModes[mode]);
        }
        currentMode = mode;
      };

      return {
        sessionId,
        resumeLost,
        async applyMode({ runtimeMode: mode }) {
          await setMode(mode);
        },
        async startTurn({
          runId,
          attempt,
          text,
          attachments = [],
          modelSelection: selection,
          runtimeMode: mode,
        }) {
          // Model and mode changes apply from this turn on, without a new session (04).
          const model = selection?.model ?? null;
          if (selection && model !== currentModel) {
            await session.setModel(model ?? host.defaultModel);
            currentModel = model;
          }
          // Effort changes live too; null returns to the model's default (05 rule 7).
          const effort = selection ? (selection.effort ?? null) : currentEffort;
          if (effort !== currentEffort) {
            try {
              await session.applyFlagSettings({
                effortLevel: effort && isEffort(effort) ? effort : null,
              });
              currentEffort = effort;
            } catch (error) {
              host.logger.warn("effort change refused", { effort, error });
            }
          }
          if (mode) await setMode(mode);
          const content = await contentOf(text, attachments);
          steering.beginTurn();
          translator.beginTurn({ runId, attempt });
          record({ t: "turn", text });
          input.push({
            type: "user",
            message: { role: "user", content },
            parent_tool_use_id: null,
          } as SDKUserMessage);
        },
        async interrupt() {
          translator.markInterrupted();
          record({ t: "interrupt" });
          withdrawPending();
          // Steers the agent has not read are withdrawn too: the core queues them again. The SDK
          // takes the option (`interrupt_cancel_queued_v1`) but does not type it yet.
          const unread = steering.stop();
          const interrupt = session.interrupt.bind(session) as (options?: {
            cancelQueued: boolean;
          }) => ReturnType<typeof session.interrupt>;
          if (unread.length === 0) {
            await interrupt();
            return;
          }
          const receipt = await interrupt({ cancelQueued: true });
          if (!receipt || unread.some((uuid) => receipt.still_queued.includes(uuid))) {
            // A CLI that cannot withdraw them would run them after the Stop: end it instead. The
            // next turn resumes the conversation in a new process.
            host.logger.warn("claude kept a steered message after a stop; ending the process");
            if (childPid !== null) await host.killTree(childPid);
            abort.abort();
          }
        },
        async respond(nativeRef, answer) {
          const p = pending.get(nativeRef);
          if (!p) return;
          pending.delete(nativeRef);
          record({ t: "answer", ref: nativeRef, a: answer });
          p.resolve(permissionResult(answer, p.request));
        },
        async steer(turn, { messageId, text, attachments = [] }) {
          steering.add(turn, messageId, await contentOf(text, attachments));
        },
        backgroundWork: () => translator.backgroundWork,
        async kill() {
          forget();
          emit(translator.endLate());
          withdrawPending();
          input.end();
          if (childPid !== null) await host.killTree(childPid);
          abort.abort();
        },
        async close() {
          forget();
          emit(translator.endLate());
          withdrawPending();
          input.end();
          abort.abort();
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
    },
  };
}
