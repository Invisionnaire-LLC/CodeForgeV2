import type { AskAnswer, ModelCatalog } from "@codeforge/contracts";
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
  /** The agent advertised models (on a session, since ACP has no passive model list). */
  reportCatalog?(models: ModelCatalog["models"]): void;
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

/** The first select option of a category (the agent lists them by priority). */
const selectOf = (options: ConfigOption[], category: string) =>
  options.find((o) => o.category === category && o.type === "select" && o.values.length > 0) ??
  null;

/**
 * Models are the agent's `model` option; efforts are its `thought_level` option, offered with
 * every model because ACP does not tie the two.
 */
function catalogOf(options: ConfigOption[]): ModelCatalog["models"] {
  const model = selectOf(options, "model");
  if (!model) return [];
  const thought = selectOf(options, "thought_level");
  const efforts = thought?.values.map((v) => v.value) ?? [];
  const defaultEffort =
    thought && typeof thought.currentValue === "string" ? thought.currentValue : null;
  return model.values.map((v) => ({
    id: v.value,
    label: v.name || v.value,
    isDefault: v.value === model.currentValue,
    efforts,
    defaultEffort,
  }));
}

export function createAcpAdapter(host: AcpHost, probe: AcpProbe | null): ProviderAdapter {
  const capabilities = acpCapabilities(probe);
  return {
    kind: "acp",
    capabilities,
    async openSession({ sessionId, cwd, resumeRef, modelSelection }) {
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

      const emit = (events: AdapterEvent[]) => {
        if (exited) return;
        for (const event of events) for (const listener of listeners) listener(event);
      };
      const takeOptions = (value: unknown) => {
        if (!Array.isArray(value)) return;
        options = configOptions(value);
        const models = catalogOf(options);
        if (models.length > 0) host.reportCatalog?.(models);
      };

      // Sessions belong to this connection; tool servers are the agent's own (none passed).
      const setup = { cwd, mcpServers: [] };
      const openNew = async () => {
        const created = await rpc.request<Json>("session/new", setup);
        takeOptions(created.configOptions);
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
            takeOptions(resumed?.configOptions);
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

      const applyChoice = async (category: string, value: string | null | undefined) => {
        // Only an advertised option and value is set (05 rule 7); "default" is never sent.
        const option = selectOf(options, category);
        if (!value || !option || option.currentValue === value) return;
        if (!option.values.some((v) => v.value === value)) return;
        const result = await rpc.request<Json>("session/set_config_option", {
          sessionId: agentSession,
          configId: option.id,
          value,
        });
        takeOptions(result?.configOptions);
      };
      if (modelSelection) {
        await applyChoice("model", modelSelection.model).catch(() => {});
        await applyChoice("thought_level", modelSelection.effort).catch(() => {});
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
            if (input.modelSelection) {
              await applyChoice("model", input.modelSelection.model);
              await applyChoice("thought_level", input.modelSelection.effort);
            }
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
