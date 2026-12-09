import type { AskAnswer, ModelCatalog, ModelSelection } from "@codeforge/contracts";
import {
  type AdapterEvent,
  type Capabilities,
  type ProviderAdapter,
  type ProviderSession,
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
import {
  type AcpTranslator,
  AUTH_REQUIRED,
  classifyFailure,
  createAcpTranslator,
  declineOption,
  permissionOptions,
  RESOURCE_NOT_FOUND,
} from "./translate.ts";

type Json = Record<string, unknown>;

/** What a session offers to choose, in catalog form. */
type AgentCatalog = Pick<ModelCatalog, "models" | "agentModes" | "defaultAgentMode">;

const isObject = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The protocol version CodeForge speaks (spec, initialization: version negotiation). */
export const ACP_PROTOCOL_VERSION = 1;

/** Host abilities the server lends the adapter; the adapter never reaches the OS itself. */
export interface AcpHost {
  /** The agent's executable and its ACP arguments. */
  command: string;
  args: readonly string[];
  /** The child environment: the server's own, cleaned (05 rule 5). */
  env: Record<string, string | undefined>;
  spawn(options: {
    command: string;
    args: readonly string[];
    cwd: string;
    env: Record<string, string | undefined>;
  }): RpcChild;
  killTree(pid: number): Promise<void>;
  /** A file in the data directory, base64-encoded, for images sent inline. */
  readAttachment(path: string): Promise<string>;
  logger: Logger;
  /** CodeForge's version, sent in the handshake. */
  clientVersion: string;
  /**
   * The agent advertised models and modes, read from a new session's defaults (ACP has no
   * passive list).
   */
  reportCatalog?(catalog: AgentCatalog): void;
  /** A session opened (signed in) or the agent asked for authentication. */
  reportAuth?(state: "ok" | "needs-login"): void;
}

/** What the agent said about itself at `initialize` (spec, initialization). */
export interface AcpProbe {
  name: string | null;
  version: string | null;
  loadSession: boolean;
  resume: boolean;
  close: boolean;
  images: boolean;
  /** Takes tool servers over streamable HTTP in `session/new` (CodeForge's own tools, M8). */
  mcpHttp: boolean;
  /** Sign-in methods the client runs in a terminal: the agent's own command plus these. */
  terminalAuth: { id: string; name: string; args: string[]; env: Record<string, string> }[];
}

const HANDSHAKE_TIMEOUT_MS = 30_000;
/** A prompt turn runs until the agent answers; the run watchdog covers a stuck agent. */
const TURN_TIMEOUT_MS = 24 * 60 * 60_000;

/**
 * Only what CodeForge implements: no file system or terminal for the agent (it uses its own
 * tools), no elicitation. Terminal sign-in runs in a setup terminal (spec, authentication).
 */
const CLIENT_CAPABILITIES = {
  fs: { readTextFile: false, writeTextFile: false },
  terminal: false,
  auth: { terminal: true },
};

/**
 * What an agent supports, from its own advertisement (05: capabilities degrade, never assumed).
 * ACP has no permission modes CodeForge could map one-to-one, so none is offered (05 rule 2): the
 * agent asks through `session/request_permission` when it decides to.
 */
export function acpCapabilities(probe: AcpProbe | null): Capabilities {
  return {
    resume: probe !== null && (probe.resume || probe.loadSession),
    steer: false,
    rollback: "none",
    runtimeModes: [],
    liveModelChange: true,
    usage: false,
    attachments: { images: probe?.images ?? false, files: true },
  };
}

function rpcFor(child: RpcChild, logger: Logger): Rpc {
  return createRpc(child, logger, { name: "acp", versionField: true });
}

function readProbe(init: Json): AcpProbe {
  const caps = isObject(init.agentCapabilities) ? init.agentCapabilities : {};
  const session = isObject(caps.sessionCapabilities) ? caps.sessionCapabilities : {};
  const prompt = isObject(caps.promptCapabilities) ? caps.promptCapabilities : {};
  const mcp = isObject(caps.mcpCapabilities) ? caps.mcpCapabilities : {};
  const info = isObject(init.agentInfo) ? init.agentInfo : {};
  const methods = Array.isArray(init.authMethods) ? init.authMethods.filter(isObject) : [];
  // An omitted or null capability means unsupported (spec, initialization: capabilities).
  return {
    name: str(info.title) || str(info.name) || null,
    version: str(info.version) || null,
    loadSession: caps.loadSession === true,
    resume: isObject(session.resume),
    close: isObject(session.close),
    images: prompt.image === true,
    mcpHttp: mcp.http === true,
    terminalAuth: methods
      .filter((m) => m.type === "terminal")
      .map((m) => ({
        id: str(m.id),
        name: str(m.name) || str(m.id),
        args: Array.isArray(m.args) ? m.args.map(String) : [],
        env: isObject(m.env)
          ? Object.fromEntries(Object.entries(m.env).map(([k, v]) => [k, String(v)]))
          : {},
      })),
  };
}

async function start(
  host: AcpHost,
  cwd: string,
): Promise<{ rpc: Rpc; child: RpcChild; probe: AcpProbe }> {
  const child = host.spawn({ command: host.command, args: host.args, cwd, env: host.env });
  const rpc = rpcFor(child, host.logger);
  try {
    const init = await rpc.request<Json>(
      "initialize",
      {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: CLIENT_CAPABILITIES,
        clientInfo: { name: "codeforge", title: "CodeForge", version: host.clientVersion },
      },
      HANDSHAKE_TIMEOUT_MS,
    );
    // The agent answers with our version or its own latest; anything else we cannot speak.
    if (init.protocolVersion !== ACP_PROTOCOL_VERSION) {
      throw new Error(
        `the agent speaks ACP version ${String(init.protocolVersion)}; CodeForge speaks ${ACP_PROTOCOL_VERSION}`,
      );
    }
    return { rpc, child, probe: readProbe(init) };
  } catch (error) {
    // An exit before the handshake reports the reason and stderr, not a broken pipe (05).
    const tail = rpc.stderrTail();
    child.end();
    if (child.pid !== null) void host.killTree(child.pid).catch(() => {});
    throw new Error(
      `The agent did not start (${error instanceof Error ? error.message : String(error)})${tail ? `: ${tail}` : ""}`,
    );
  }
}

async function stop(host: AcpHost, rpc: Rpc, child: RpcChild): Promise<void> {
  child.end();
  const exited = await Promise.race([
    rpc.closed.then(() => true),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);
  if (!exited && child.pid !== null) await host.killTree(child.pid).catch(() => {});
}

/**
 * A passive check (05 rule 4): the handshake only. No session opens, so no tool servers, hooks
 * or sign-in flows run.
 */
export async function probeAcp(host: AcpHost, cwd: string): Promise<AcpProbe> {
  const { rpc, child, probe } = await start(host, cwd);
  await stop(host, rpc, child);
  return probe;
}

interface ConfigOption {
  id: string;
  category: string;
  type: string;
  currentValue: unknown;
  values: { value: string; name: string; description: string }[];
}

function configOptions(value: unknown): ConfigOption[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isObject).map((o) => ({
    id: str(o.id),
    category: str(o.category),
    type: str(o.type),
    currentValue: o.currentValue,
    // Values may come grouped (spec, session config options: grouped select options).
    values: (Array.isArray(o.options) ? o.options.filter(isObject) : [])
      .flatMap((v) => (Array.isArray(v.options) ? v.options.filter(isObject) : [v]))
      .map((v) => ({ value: str(v.value), name: str(v.name), description: str(v.description) })),
  }));
}

/** The choices CodeForge passes on, by their ACP config option category. */
const CATEGORIES = ["model", "thought_level", "mode"] as const;
type Category = (typeof CATEGORIES)[number];

/** The first select option of a category (the agent lists them by priority). */
const selectOf = (options: ConfigOption[], category: string) =>
  options.find((o) => o.category === category && o.type === "select" && o.values.length > 0) ??
  null;

/** A "default" entry is the agent's label for its own default, which CodeForge's Default is. */
const choosable = (v: { value: string }) => v.value.toLowerCase() !== "default";

/**
 * The agent's session modes (spec, session modes): the `mode` config option, or the older `modes`
 * state for agents that only send that. Ids pass through as the agent gave them (05 rule 3).
 */
interface ModeState {
  /** The config option carrying them; null when they came as the older `modes` state. */
  configId: string | null;
  current: string | null;
  modes: ModelCatalog["agentModes"];
}

function modeState(options: ConfigOption[], legacy: unknown): ModeState | null {
  const option = selectOf(options, "mode");
  if (option) {
    return {
      configId: option.id,
      current: typeof option.currentValue === "string" ? option.currentValue : null,
      modes: option.values.map((v) => ({
        id: v.value,
        label: v.name || v.value,
        description: v.description,
      })),
    };
  }
  if (!isObject(legacy) || !Array.isArray(legacy.availableModes)) return null;
  const modes = legacy.availableModes
    .filter(isObject)
    .filter((m) => str(m.id))
    .map((m) => ({
      id: str(m.id),
      label: str(m.name) || str(m.id),
      description: str(m.description),
    }));
  if (modes.length === 0) return null;
  return { configId: null, current: str(legacy.currentModeId) || null, modes };
}

/**
 * The older `models` state (`availableModels`, set with `session/set_model`), which agents such as
 * OpenCode send instead of a `model` config option. OpenCode lists each effort as a model of its
 * own, `<model id>/<effort>`; those fold into their model's efforts so the picker lists models.
 */
interface ModelState {
  /** The full id the session runs, an effort variant included. */
  current: string | null;
  models: { id: string; label: string; efforts: string[] }[];
}

function modelState(legacy: unknown): ModelState | null {
  if (!isObject(legacy) || !Array.isArray(legacy.availableModels)) return null;
  const listed = legacy.availableModels
    .filter(isObject)
    .map((m) => ({ id: str(m.modelId), label: str(m.name) || str(m.modelId) }))
    .filter((m) => m.id && choosable({ value: m.id }));
  const ids = new Set(listed.map((m) => m.id));
  const models = listed
    .filter((m) => !variantOf(m.id, ids))
    .map((m) => ({ ...m, efforts: [] as string[] }));
  for (const m of listed) {
    const variant = variantOf(m.id, ids);
    if (!variant) continue;
    const base = models.find((b) => b.id === variant.model);
    // A variant of a variant has no model to fold into; it stays a model of its own.
    if (base) base.efforts.push(variant.effort);
    else models.push({ ...m, efforts: [] });
  }
  if (models.length === 0) return null;
  return { current: str(legacy.currentModelId) || null, models };
}

/** `<model>/<effort>` when the part before the last slash is itself a listed model. */
function variantOf(id: string, ids: ReadonlySet<string>): { model: string; effort: string } | null {
  const slash = id.lastIndexOf("/");
  if (slash <= 0 || slash === id.length - 1) return null;
  const model = id.slice(0, slash);
  return ids.has(model) ? { model, effort: id.slice(slash + 1) } : null;
}

/** A full model id split into its model and effort, by the state's own models. */
function splitModel(
  state: ModelState,
  id: string | null,
): { model: string; effort: string | null } {
  if (!id) return { model: "", effort: null };
  const variant = variantOf(id, new Set(state.models.map((m) => m.id)));
  return variant ?? { model: id, effort: null };
}

/**
 * Models are the agent's `model` option, or the older models state when there is none; efforts
 * are a model's own variants, else the `thought_level` option, offered with every model because
 * ACP does not tie the two. Modes are the agent's own.
 */
function catalogOf(
  options: ConfigOption[],
  modes: ModeState | null,
  legacyModels: ModelState | null,
): AgentCatalog {
  const model = selectOf(options, "model");
  const thought = selectOf(options, "thought_level");
  const efforts = thought?.values.filter(choosable).map((v) => v.value) ?? [];
  const defaultEffort =
    thought &&
    typeof thought.currentValue === "string" &&
    choosable({ value: thought.currentValue })
      ? thought.currentValue
      : null;
  const agentModes = modes?.modes ?? [];
  const defaultAgentMode = modes?.current ?? null;
  if (!model && legacyModels) {
    const current = splitModel(legacyModels, legacyModels.current);
    return {
      models: legacyModels.models.map((m) => {
        const own = m.efforts.length > 0;
        return {
          id: m.id,
          label: m.label,
          isDefault: m.id === current.model,
          efforts: own ? m.efforts : efforts,
          defaultEffort: own ? (m.id === current.model ? current.effort : null) : defaultEffort,
        };
      }),
      agentModes,
      defaultAgentMode,
    };
  }
  return {
    models: (model?.values ?? []).filter(choosable).map((v) => ({
      id: v.value,
      label: v.name || v.value,
      isDefault: v.value === model?.currentValue,
      efforts,
      defaultEffort,
    })),
    agentModes,
    defaultAgentMode,
  };
}

export function createAcpAdapter(host: AcpHost, probe: AcpProbe | null): ProviderAdapter {
  const capabilities = acpCapabilities(probe);
  return {
    kind: "acp",
    capabilities,
    async openSession({ sessionId, cwd, resumeRef, modelSelection, toolServer }) {
      const { rpc, child, probe: live } = await start(host, cwd);
      const translator: AcpTranslator = createAcpTranslator();
      const listeners = new Set<(event: AdapterEvent) => void>();
      const exitListeners = new Set<(reason: string) => void>();
      /** Open permission requests by their JSON-RPC id, with the options offered. */
      const asks = new Map<string, { id: RpcId; options: unknown }>();
      let exited = false;
      let reported = false;
      let interruptWanted = false;
      let options: ConfigOption[] = [];
      /** The older `modes` state, for agents that send modes only that way. */
      let legacyModes: Json | null = null;
      let modes: ModeState | null = null;
      /** The older `models` state, for agents that send models only that way (OpenCode). */
      let legacyModels: ModelState | null = null;
      /** What the session started with, restored when a choice is cleared. */
      const starting = new Map<Category, string>();
      let startingModel: string | null = null;

      const emit = (events: AdapterEvent[]) => {
        if (exited) return;
        for (const event of events) for (const listener of listeners) listener(event);
      };
      const takeOptions = (value: unknown, legacy?: unknown, models?: unknown) => {
        if (Array.isArray(value)) options = configOptions(value);
        if (isObject(legacy)) legacyModes = legacy;
        modes = modeState(options, legacyModes);
        const state = modelState(models);
        if (state) legacyModels = state;
      };
      /** Models come from the older state only when there is no `model` config option. */
      const usesLegacyModels = () => legacyModels !== null && selectOf(options, "model") === null;
      const current = (category: Category): string | null => {
        if (category === "mode") return modes?.current ?? null;
        const value = selectOf(options, category)?.currentValue;
        return typeof value === "string" ? value : null;
      };
      /** Records the session's starting values; a new session's are the agent's defaults. */
      const opened = (fresh: boolean) => {
        for (const category of CATEGORIES) {
          const value = current(category);
          if (value !== null) starting.set(category, value);
        }
        startingModel = legacyModels?.current ?? null;
        const catalog = catalogOf(options, modes, legacyModels);
        if (fresh && (catalog.models.length > 0 || catalog.agentModes.length > 0)) {
          host.reportCatalog?.(catalog);
        }
      };

      // Sessions belong to this connection. The agent keeps its own tool servers; CodeForge adds
      // its tools for the thread when the agent takes HTTP servers (M8).
      const setup = {
        cwd,
        mcpServers:
          toolServer && live.mcpHttp
            ? [
                {
                  type: "http",
                  name: toolServer.name,
                  url: toolServer.url,
                  headers: Object.entries(toolServer.headers).map(([name, value]) => ({
                    name,
                    value,
                  })),
                },
              ]
            : [],
      };
      const openNew = async () => {
        const created = await rpc.request<Json>("session/new", setup);
        takeOptions(created.configOptions, created.modes, created.models);
        opened(true);
        return str(created.sessionId);
      };
      let agentSession: string;
      let resumeLost = false;
      try {
        if (resumeRef && (live.resume || live.loadSession)) {
          try {
            // Resume skips the history replay; load replays it as updates, which no turn takes.
            const method = live.resume ? "session/resume" : "session/load";
            const resumed = await rpc.request<Json>(method, { sessionId: resumeRef, ...setup });
            takeOptions(resumed?.configOptions, resumed?.modes, resumed?.models);
            opened(false);
            agentSession = resumeRef;
          } catch (error) {
            // Only "not found" means the conversation is gone; anything else keeps the reference
            // for a later try (05 rule 15).
            if (!(error instanceof RpcError) || error.code !== RESOURCE_NOT_FOUND) throw error;
            host.logger.warn("acp resume found no session; starting fresh", {
              message: error.message,
            });
            resumeLost = true;
            agentSession = await openNew();
          }
        } else {
          resumeLost = resumeRef !== undefined;
          agentSession = await openNew();
        }
        host.reportAuth?.("ok");
      } catch (error) {
        await stop(host, rpc, child);
        if (error instanceof RpcError && error.code === AUTH_REQUIRED) {
          host.reportAuth?.("needs-login");
          throw new Error(`The agent needs you to sign in first (${error.message}).`);
        }
        throw error;
      }

      const applyChoice = async (category: Category, chosen: string | null | undefined) => {
        // Only an advertised option and value is set (05 rule 7). No choice means the session's
        // starting value, so clearing a choice undoes it rather than leaving it in place.
        const value = chosen ?? starting.get(category);
        if (!value || current(category) === value) return;
        if (category === "mode" && modes?.configId === null) {
          if (!modes.modes.some((m) => m.id === value)) return;
          await rpc.request("session/set_mode", { sessionId: agentSession, modeId: value });
          takeOptions(undefined, { ...legacyModes, currentModeId: value });
          return;
        }
        const option = selectOf(options, category);
        if (!option?.values.some((v) => v.value === value)) return;
        const result = await rpc.request<Json>("session/set_config_option", {
          sessionId: agentSession,
          configId: option.id,
          value,
        });
        takeOptions(result?.configOptions);
      };
      /**
       * The older models state: the model and its effort variant are one id, set together. No
       * model means the session's starting one; no effort, that model's own default (its starting
       * effort when it is the starting model). Returns whether the effort was taken here.
       */
      const applyLegacyModel = async (model: string | null, effort: string | null) => {
        const state = legacyModels;
        if (!state) return false;
        const start = splitModel(state, startingModel);
        const base = model ?? start.model;
        const known = state.models.find((m) => m.id === base);
        if (!known) return false;
        const wanted = effort ?? (base === start.model ? start.effort : null);
        const target = wanted && known.efforts.includes(wanted) ? `${base}/${wanted}` : base;
        if (target !== state.current) {
          await rpc.request("session/set_model", { sessionId: agentSession, modelId: target });
          legacyModels = { ...state, current: target };
        }
        return known.efforts.length > 0;
      };
      const applySelection = async (selection: ModelSelection) => {
        let effortTaken = false;
        if (usesLegacyModels()) {
          effortTaken = await applyLegacyModel(selection.model, selection.effort);
        } else {
          await applyChoice("model", selection.model);
        }
        if (!effortTaken) await applyChoice("thought_level", selection.effort);
        await applyChoice("mode", selection.agentMode);
      };
      if (modelSelection) await applySelection(modelSelection).catch(() => {});

      const finishExit = (reason: string) => {
        if (exited) return;
        const tail = rpc.stderrTail();
        emit(
          translator.fail(
            interruptWanted
              ? { code: "cancelled", message: "Stopped." }
              : {
                  code: "process_lost",
                  message: `The agent stopped unexpectedly (${reason})${tail ? `: ${tail}` : ""}`,
                },
          ),
        );
        exited = true;
        for (const listener of exitListeners) listener(reason);
        exitListeners.clear();
      };
      void rpc.closed.then(finishExit);

      rpc.onNotification((method, params) => {
        if (method !== "session/update" || params.sessionId !== agentSession) return;
        const update = isObject(params.update) ? params.update : {};
        if (update.sessionUpdate === "config_option_update") {
          takeOptions(update.configOptions);
          return;
        }
        if (update.sessionUpdate === "current_mode_update") {
          // The agent changed mode itself (leaving plan mode, say): keep in step either way.
          const id = str(update.currentModeId);
          const configId = modes?.configId;
          if (configId) {
            options = options.map((o) => (o.id === configId ? { ...o, currentValue: id } : o));
          }
          takeOptions(undefined, legacyModes ? { ...legacyModes, currentModeId: id } : undefined);
          return;
        }
        emit(translator.update(update));
      });

      rpc.onRequest((id, method, params) => {
        const ref = translator.activeTurn;
        if (method !== "session/request_permission") {
          // Not advertised (fs, terminal, elicitation): refused, so the agent is never left waiting.
          rpc.respondError(id, -32601, `CodeForge does not offer ${method}.`);
          return;
        }
        if (params.sessionId !== agentSession || !ref) {
          rpc.respond(id, { outcome: { outcome: "cancelled" } });
          return;
        }
        const toolCall = isObject(params.toolCall) ? params.toolCall : {};
        // The request may carry the tool call's latest details; show them on its item too.
        emit(translator.update({ ...toolCall, sessionUpdate: "tool_call_update" }));
        const nativeRef = `permission:${String(id)}`;
        asks.set(nativeRef, { id, options: params.options });
        const { prompt, detail } = translator.askDetail(toolCall);
        emit([
          {
            type: "ask-opened",
            ...ref,
            nativeRef,
            kind: "approval",
            prompt,
            detail,
            options: permissionOptions(params.options),
            questions: [],
          },
        ]);
      });

      /** Every pending permission request gets the cancelled outcome (spec, cancellation). */
      const cancelAsks = () => {
        const ref = translator.activeTurn;
        for (const [nativeRef, ask] of asks) {
          rpc.respond(ask.id, { outcome: { outcome: "cancelled" } });
          if (ref) emit([{ type: "ask-resolved", ...ref, nativeRef, resolution: "withdrawn" }]);
        }
        asks.clear();
      };

      const session: ProviderSession = {
        sessionId,
        resumeLost,
        // An agent's mode is its own to enforce, and it takes one at any time (decision 221).
        async applyMode({ agentMode }) {
          await applyChoice("mode", agentMode);
        },
        async startTurn(input) {
          const ref: TurnRef = { runId: input.runId, attempt: input.attempt };
          translator.beginTurn(ref);
          interruptWanted = false;
          if (!reported) {
            reported = true;
            emit([{ type: "session-updated", ...ref, nativeSessionId: agentSession }]);
          }
          const failed = (error: unknown) => {
            if (error instanceof RpcClosed) return; // the exit path settles the turn
            cancelAsks();
            const failure = interruptWanted
              ? { code: "cancelled" as const, message: "Stopped." }
              : error instanceof RpcError
                ? classifyFailure(error.code, error.message)
                : classifyFailure(null, error instanceof Error ? error.message : String(error));
            if (failure.code === "auth_required") host.reportAuth?.("needs-login");
            emit(translator.fail(failure));
          };
          let prompt: Promise<Json>;
          try {
            // A mode that cannot be set fails the turn rather than run in another one.
            if (input.modelSelection) await applySelection(input.modelSelection);
            const attached = input.attachments ?? [];
            // Images go inline when the agent takes them; other files by their path (05 rule 12).
            const inline = live.images ? attached.filter((a) => a.kind === "image") : [];
            const images = await Promise.all(
              inline.map(async (a) => ({
                type: "image",
                mimeType: a.mime,
                data: await host.readAttachment(a.path),
              })),
            );
            const listed = attached.filter((a) => !inline.includes(a));
            prompt = rpc.request<Json>(
              "session/prompt",
              {
                sessionId: agentSession,
                prompt: [{ type: "text", text: withFileList(input.text, listed) }, ...images],
              },
              TURN_TIMEOUT_MS,
            );
          } catch (error) {
            failed(error);
            return;
          }
          // ACP has no turn-started notification: the turn runs once the prompt is sent. The
          // turn's end arrives as the prompt's answer; until then asks and stops go through.
          emit([{ type: "turn-updated", phase: "started", ...ref }]);
          if (interruptWanted) rpc.notify("session/cancel", { sessionId: agentSession });
          void prompt.then((result) => {
            cancelAsks();
            emit(translator.end(interruptWanted ? "cancelled" : str(result?.stopReason)));
          }, failed);
        },
        async interrupt() {
          interruptWanted = true;
          cancelAsks();
          if (translator.activeTurn) rpc.notify("session/cancel", { sessionId: agentSession });
        },
        async respond(nativeRef, answer: AskAnswer) {
          const ask = asks.get(nativeRef);
          if (!ask) return;
          asks.delete(nativeRef);
          // The option id goes back unchanged (05 rule 3); a decline picks the agent's own
          // rejection, or cancels when it offered none.
          const optionId =
            "optionId" in answer
              ? answer.optionId
              : "decline" in answer
                ? declineOption(ask.options)
                : null;
          rpc.respond(ask.id, {
            outcome: optionId ? { outcome: "selected", optionId } : { outcome: "cancelled" },
          });
        },
        async steer() {
          throw new Error("ACP agents take one message per turn.");
        },
        async kill() {
          interruptWanted = true;
          if (child.pid !== null) await host.killTree(child.pid);
        },
        async close() {
          listeners.clear();
          if (live.close) {
            // A session already gone answers "not found", which is fine (spec, session close).
            await rpc.request("session/close", { sessionId: agentSession }, 5000).catch(() => {});
          }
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
