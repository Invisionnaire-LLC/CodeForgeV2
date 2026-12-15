import {
  ACP_CUSTOM,
  accountSpeeds,
  acpAgent,
  acpAgentId,
  type CommandPayload,
  continuesConversation,
  HOME_KINDS,
  homeKey,
  type InstanceView,
  localMcpKey,
  type ModelSelection,
  offersSpeed,
  type RuntimeMode,
  STANDARD_SPEED,
  selectedModel,
  type ThreadView,
  type UsageLimit,
} from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { ReadModel } from "../ports.ts";
import { approveOpenAsks } from "./ask.ts";

/**
 * Kinds a user can add accounts for: the two first-party providers, and any ACP agent the registry
 * knows or one the account names itself (`acp:custom`, with its own command). The replay provider
 * is built in, never added.
 */
function addable(kind: string, binaryPath: string | null): string | null {
  if (kind === "claude" || kind === "codex") return null;
  const agent = acpAgentId(kind);
  if (agent === ACP_CUSTOM) return binaryPath ? null : "A custom agent needs its command.";
  if (agent !== null && acpAgent(kind)) return null;
  return "CodeForge cannot add accounts of that kind.";
}

/** A stored mode the account no longer offers reads as supervised (S43). */
export function effectiveMode(thread: ThreadView, instance: InstanceView | null): RuntimeMode {
  const modes = instance?.capabilities.runtimeModes ?? [];
  return modes.includes(thread.runtimeMode) ? thread.runtimeMode : "supervised";
}

/** Keeps a model and mode the account offers; otherwise falls back to the account's default. */
function carriedSelection(selection: ModelSelection, instance: InstanceView): ModelSelection {
  const agentMode = instance.catalog?.agentModes.some((m) => m.id === selection.agentMode)
    ? selection.agentMode
    : null;
  const model = instance.catalog?.models.find((m) => m.id === selection.model);
  const runsOn = model ?? selectedModel(instance.catalog, null);
  // A speed chosen on purpose stays chosen, Standard above all: it is what the user pays.
  const speed =
    selection.speed && offersSpeed(runsOn, selection.speed) ? { speed: selection.speed } : {};
  // An effort chosen for a model that is gone does not move to the default one.
  const effortOn = selection.model === null ? runsOn : model;
  return {
    model: model?.id ?? null,
    effort:
      selection.effort && effortOn?.efforts.includes(selection.effort) ? selection.effort : null,
    agentMode,
    ...speed,
  };
}

const threadEvent = (thread: ThreadView, event: NewEvent["event"]): NewEvent => ({
  event,
  projectId: thread.projectId,
  threadId: thread.id,
});

/**
 * A mode chosen while a run is going reaches the agent at once, not with the next message
 * (decision 221): the job hands it to the live session. With nothing running, the next turn's
 * start carries it, as it always did.
 */
function modeApplyJobs(thread: ThreadView, read: ReadModel, ctx: DecideContext) {
  if (!read.activeRun(thread.id)) return [];
  return [
    {
      id: ctx.newId("job"),
      type: "mode-apply" as const,
      threadId: thread.id,
      payload: { threadId: thread.id },
    },
  ];
}

export function decideThreadSetModel(
  payload: CommandPayload<"thread.setModel">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const instance = read.instance(thread.instanceId);
  const { model, effort, agentMode, speed } = payload.modelSelection;
  // "Default" is a label, never a model id (05 rule 6).
  if (model !== null && model.toLowerCase() === "default") {
    return reject("model_unknown", "Choose a model, or clear the choice for the default.");
  }
  const known = selectedModel(instance?.catalog, model);
  if (model !== null && instance?.catalog && !known) {
    return reject("model_unknown", "This account does not offer that model.");
  }
  if (effort !== null && known && !known.efforts.includes(effort)) {
    return reject("model_unknown", "That model does not offer this effort level.");
  }
  if (speed && !offersSpeed(selectedModel(instance?.catalog, model), speed)) {
    return reject("model_unknown", "That model does not offer this speed.");
  }
  // An agent's modes are its own: only one it offers is passed on (05 rule 3).
  if (agentMode !== null && !instance?.catalog?.agentModes.some((m) => m.id === agentMode)) {
    return reject("model_unknown", "This agent does not offer that mode.");
  }
  return accept(
    [
      threadEvent(thread, {
        type: "thread.modelChanged",
        payload: {
          threadId: thread.id,
          modelSelection: { model, effort, agentMode, ...(speed ? { speed } : {}) },
        },
      }),
    ],
    // Only the agent's mode is taken mid-run; a model, effort or speed waits for the next turn.
    agentMode !== thread.modelSelection.agentMode ? modeApplyJobs(thread, read, ctx) : [],
  );
}

export function decideThreadSetRuntimeMode(
  payload: CommandPayload<"thread.setRuntimeMode">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  const instance = read.instance(thread.instanceId);
  if (!instance?.capabilities.runtimeModes.includes(payload.runtimeMode)) {
    return reject("mode_unsupported", "This account cannot enforce that mode.");
  }
  const changed = payload.runtimeMode !== thread.runtimeMode;
  const run = read.activeRun(thread.id);
  // The session takes the mode before any answer reaches it, so the agent's next action does
  // not ask again.
  const approved =
    changed && run && payload.runtimeMode === "full-access"
      ? approveOpenAsks(run, read, ctx)
      : { events: [], jobs: [] };
  return accept(
    [
      threadEvent(thread, {
        type: "thread.runtimeModeChanged",
        payload: { threadId: thread.id, runtimeMode: payload.runtimeMode },
      }),
      ...approved.events,
    ],
    [...(changed ? modeApplyJobs(thread, read, ctx) : []), ...approved.jobs],
  );
}

/**
 * Move an idle thread to another account (S42). An account of the same provider continues the
 * native conversation; another provider's next turn starts fresh with a summary (a handoff).
 */
export function decideThreadSetInstance(
  payload: CommandPayload<"thread.setInstance">,
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread) return reject("not_found", "No such thread.");
  if (thread.instanceId === payload.instanceId) return accept([]);
  if (read.activeRun(thread.id) || read.nextQueuedRun(thread.id)) {
    return reject("thread_busy", "Wait for the current and queued runs first.");
  }
  const next = read.instance(payload.instanceId);
  if (!next) return reject("not_found", "No such account.");
  if (!next.enabled || !next.available) {
    return reject("instance_disabled", "That account is not available.");
  }
  const current = read.instance(thread.instanceId);
  const hasHistory = read.maxRunOrdinal(thread.id) > 0;
  // The same provider continues the conversation; from another folder, the server carries the
  // conversation's file there when the session opens (decision 263).
  const continues = current !== null && continuesConversation(current, next);
  const nativeSessionId = current ? read.nativeSession(thread.id, current.id) : null;
  return accept([
    ...(continues && nativeSessionId
      ? [
          threadEvent(thread, {
            type: "session.updated",
            payload: { threadId: thread.id, instanceId: next.id, nativeSessionId },
          }),
        ]
      : []),
    threadEvent(thread, {
      type: "thread.instanceChanged",
      payload: {
        threadId: thread.id,
        instanceId: next.id,
        handoff: hasHistory && !continues,
        modelSelection: carriedSelection(thread.modelSelection, next),
      },
    }),
  ]);
}

export function decideInstanceAdd(
  payload: CommandPayload<"instance.add">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const binaryPath = payload.binaryPath?.trim() || null;
  const refused = addable(payload.kind, binaryPath);
  if (refused) return reject("kind_unknown", refused);
  if (payload.customModels?.length && !takesCustomModels(payload.kind)) {
    return reject("validation_failed", "Only Claude accounts take their own model list.");
  }
  if (nameTaken(read, payload.kind, payload.label, null)) return takenName();
  const homeDir = payload.homeDir?.trim() || null;
  if (homeTaken(read, payload.kind, homeDir, null)) return takenHome();
  const id = ctx.newId("instance");
  const order = Math.max(0, ...read.instances().map((i) => i.sortOrder)) + 1;
  return accept(
    [
      {
        event: {
          type: "instance.added",
          payload: {
            instance: {
              id,
              kind: payload.kind,
              label: payload.label,
              enabled: true,
              available: false,
              detail: "Checking…",
              homeDir,
              authState: "unknown",
              identity: null,
              cliVersion: null,
              catalog: null,
              capabilities: {
                resume: false,
                steer: false,
                rollback: "none",
                runtimeModes: [],
                liveModelChange: false,
                usage: false,
                attachments: { images: false, files: false },
                rollbackPastCompaction: false,
                oneShot: false,
              },
              sortOrder: order,
              limits: [],
              connectors: [],
              connectorsOff: { all: false, names: [] },
              localMcp: [],
              localMcpOn: [],
              binaryPath,
              envAllowlist: payload.envAllowlist ?? null,
              launchArgs:
                payload.launchArgs && payload.launchArgs.length > 0 ? payload.launchArgs : null,
              accentColor: payload.accentColor ?? null,
              mark: payload.mark ?? null,
              customModels: uniqueModels(payload.customModels ?? []),
              hiddenModels: uniqueModels(payload.hiddenModels ?? []),
              logo: payload.logo ?? null,
              gateway: null,
            },
          },
        },
      },
    ],
    [],
    [id],
  );
}

/** Model ids once each, in the order given (decision 292). */
const uniqueModels = (models: readonly string[]) => [...new Set(models.map((m) => m.trim()))];

/** Only Claude accounts take their own model list for now (decision 292). */
const takesCustomModels = (kind: string) => kind === "claude";

/** Two accounts of one provider never share a name, whatever its letter case (decision 251). */
function nameTaken(read: ReadModel, kind: string, label: string, self: string | null): boolean {
  const name = label.trim().toLowerCase();
  return read
    .instances()
    .some((i) => i.id !== self && i.kind === kind && i.label.trim().toLowerCase() === name);
}

const takenName = () =>
  reject("account_name_taken", "Another account of this provider already has that name.");

/**
 * Two accounts of one provider never share a config folder: they would share one sign-in and one
 * history (decision 263). The CLI's default folder is null; the server stores it so.
 */
function homeTaken(read: ReadModel, kind: string, homeDir: string | null, self: string | null) {
  if (!HOME_KINDS.has(kind)) return false;
  const key = homeKey({ kind, homeDir });
  return read.instances().some((i) => i.id !== self && homeKey(i) === key);
}

const takenHome = () =>
  reject("account_home_taken", "Another account of this provider already uses that folder.");

export function decideInstanceUpdate(
  payload: CommandPayload<"instance.update">,
  read: ReadModel,
): Decision {
  const instance = read.instance(payload.instanceId);
  if (!instance) return reject("not_found", "No such account.");
  if (payload.label !== undefined && nameTaken(read, instance.kind, payload.label, instance.id)) {
    return takenName();
  }
  if (instance.kind === "replay" && payload.homeDir !== undefined) {
    return reject("validation_failed", "The replay provider has no home folder.");
  }
  if (
    payload.homeDir !== undefined &&
    homeTaken(read, instance.kind, payload.homeDir.trim() || null, instance.id)
  ) {
    return takenHome();
  }
  if (
    acpAgentId(instance.kind) === ACP_CUSTOM &&
    payload.binaryPath !== undefined &&
    !payload.binaryPath.trim()
  ) {
    return reject("validation_failed", "A custom agent needs its command.");
  }
  if (payload.customModels?.length && !takesCustomModels(instance.kind)) {
    return reject("validation_failed", "Only Claude accounts take their own model list.");
  }
  if (payload.speed) {
    const speeds = accountSpeeds(instance.catalog);
    const offered = payload.speed === STANDARD_SPEED || speeds.some((s) => s.id === payload.speed);
    if (speeds.length === 0 || !offered) {
      return reject("validation_failed", "No model of this account offers that speed.");
    }
  }
  return accept([
    {
      event: {
        type: "instance.updated",
        payload: {
          instanceId: instance.id,
          ...(payload.label === undefined ? {} : { label: payload.label }),
          // Clearing a field removes the setting rather than storing an empty value (05).
          ...(payload.homeDir === undefined ? {} : { homeDir: payload.homeDir.trim() || null }),
          ...(payload.binaryPath === undefined
            ? {}
            : { binaryPath: payload.binaryPath.trim() || null }),
          ...(payload.envAllowlist === undefined
            ? {}
            : {
                envAllowlist:
                  payload.envAllowlist && payload.envAllowlist.length > 0
                    ? payload.envAllowlist
                    : null,
              }),
          ...(payload.launchArgs === undefined
            ? {}
            : {
                launchArgs:
                  payload.launchArgs && payload.launchArgs.length > 0 ? payload.launchArgs : null,
              }),
          ...(payload.customModels === undefined
            ? {}
            : { customModels: uniqueModels(payload.customModels) }),
          ...(payload.hiddenModels === undefined
            ? {}
            : { hiddenModels: uniqueModels(payload.hiddenModels) }),
          ...(payload.speed === undefined ? {} : { speed: payload.speed }),
          ...(payload.logo === undefined ? {} : { logo: payload.logo }),
          ...(payload.accentColor === undefined ? {} : { accentColor: payload.accentColor }),
          ...(payload.mark === undefined ? {} : { mark: payload.mark }),
        },
      },
    },
  ]);
}

export function decideInstanceSetEnabled(
  payload: CommandPayload<"instance.setEnabled">,
  read: ReadModel,
): Decision {
  const instance = read.instance(payload.instanceId);
  if (!instance) return reject("not_found", "No such account.");
  if (instance.enabled === payload.enabled) return accept([]);
  return accept([
    {
      event: {
        type: "instance.updated",
        payload: { instanceId: instance.id, enabled: payload.enabled },
      },
    },
  ]);
}

/** Removing an account never deletes the CLI's own files; bound threads must move first. */
export function decideInstanceRemove(
  payload: CommandPayload<"instance.remove">,
  read: ReadModel,
): Decision {
  const instance = read.instance(payload.instanceId);
  if (!instance) return reject("not_found", "No such account.");
  if (instance.kind === "replay") {
    return reject("validation_failed", "The replay provider is built in.");
  }
  const bound = read.threadsOfInstance(instance.id).length;
  if (bound > 0) {
    return reject("instance_in_use", `${bound} threads still use this account; move them first.`);
  }
  return accept([{ event: { type: "instance.removed", payload: { instanceId: instance.id } } }]);
}

/**
 * An account's usage windows after a turn reported some (decision 256). The provider's own
 * report, read outside turns, is the full set with shares; a turn's report may name fewer windows
 * and leave the share out. So the turn's windows update the stored ones by id, a missing share
 * keeps the stored one, and windows the turn did not name stay until they reset.
 */
export function mergeLimits(
  current: readonly UsageLimit[],
  reported: readonly UsageLimit[],
): UsageLimit[] {
  const merged = current.map((limit) => {
    const update = reported.find((r) => r.id === limit.id);
    if (!update) return limit;
    return update.usedPercent === null ? { ...update, usedPercent: limit.usedPercent } : update;
  });
  for (const limit of reported) if (!current.some((c) => c.id === limit.id)) merged.push(limit);
  return merged;
}

/** Internal: health, sign-in, model and usage reports from the server's checks. Unchanged → no event. */
/** Turns one connector or all of them off or on (decision 272); Claude accounts only. */
export function decideInstanceSetConnectors(
  payload: CommandPayload<"instance.setConnectors">,
  read: ReadModel,
): Decision {
  const instance = read.instance(payload.instanceId);
  if (!instance) return reject("not_found", "No such account.");
  if (instance.kind !== "claude") {
    return reject("connectors_unsupported", "Only Claude accounts have claude.ai connectors.");
  }
  const current = instance.connectorsOff;
  const names = new Set(current.names);
  if (payload.connector) {
    if (payload.connector.off) names.add(payload.connector.name);
    else names.delete(payload.connector.name);
  }
  if (names.size > 100)
    return reject("validation_failed", "At most 100 connectors can be turned off.");
  const connectorsOff = { all: payload.all ?? current.all, names: [...names].sort() };
  if (JSON.stringify(connectorsOff) === JSON.stringify(current)) return accept([]);
  return accept([
    {
      event: {
        type: "instance.connectorsOffChanged",
        payload: { instanceId: instance.id, connectorsOff },
      },
    },
  ]);
}

/** Turns one of this machine's MCP servers on or off (decision 280); Claude accounts only. */
export function decideInstanceSetLocalMcp(
  payload: CommandPayload<"instance.setLocalMcp">,
  read: ReadModel,
): Decision {
  const instance = read.instance(payload.instanceId);
  if (!instance) return reject("not_found", "No such account.");
  if (instance.kind !== "claude") {
    return reject("local_mcp_unsupported", "Only Claude accounts use this machine's MCP servers.");
  }
  const names = new Set(instance.localMcpOn);
  const key = localMcpKey(payload);
  if (payload.approval) {
    // An earlier version of the same entry is no longer turned on by anything: forget it.
    const earlier = `${localMcpKey({ ...payload, approval: undefined })}#`;
    for (const name of names) if (name.startsWith(earlier)) names.delete(name);
  }
  if (payload.on) names.add(key);
  else names.delete(key);
  if (names.size > 100) return reject("validation_failed", "At most 100 servers can be on.");
  const on = [...names].sort();
  if (JSON.stringify(on) === JSON.stringify(instance.localMcpOn)) return accept([]);
  return accept([
    { event: { type: "instance.localMcpOnChanged", payload: { instanceId: instance.id, on } } },
  ]);
}

export function decideInstanceReport(
  command: Extract<
    InternalCommand,
    {
      type:
        | "instance.seed"
        | "instance.health"
        | "instance.auth"
        | "instance.catalog"
        | "instance.connectors"
        | "instance.localMcp"
        | "instance.limits";
    }
  >,
  read: ReadModel,
): Decision {
  if (command.type === "instance.seed") {
    const events: NewEvent[] = command.payload.instances
      .filter((i) => !read.instance(i.id))
      .map((instance) => ({ event: { type: "instance.added", payload: { instance } } }));
    return events.length > 0 ? accept(events) : { kind: "drop", reason: "already seeded" };
  }
  const instance = read.instance(command.payload.instanceId);
  if (!instance) return { kind: "drop", reason: "no such instance" };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  switch (command.type) {
    case "instance.health": {
      const { available, detail, cliVersion, capabilities } = command.payload;
      if (
        instance.available === available &&
        (instance.detail ?? null) === detail &&
        instance.cliVersion === cliVersion &&
        same(instance.capabilities, capabilities)
      ) {
        return { kind: "drop", reason: "unchanged" };
      }
      return accept([{ event: { type: "instance.healthChanged", payload: command.payload } }]);
    }
    case "instance.auth":
      if (
        instance.authState === command.payload.authState &&
        instance.identity === command.payload.identity &&
        instance.gateway === (command.payload.gateway ?? null)
      ) {
        return { kind: "drop", reason: "unchanged" };
      }
      return accept([{ event: { type: "instance.authChanged", payload: command.payload } }]);
    case "instance.catalog":
      if (
        same(instance.catalog?.models, command.payload.catalog.models) &&
        same(instance.catalog?.agentModes, command.payload.catalog.agentModes) &&
        instance.catalog?.defaultAgentMode === command.payload.catalog.defaultAgentMode
      ) {
        return { kind: "drop", reason: "unchanged" };
      }
      return accept([{ event: { type: "instance.catalogChanged", payload: command.payload } }]);
    case "instance.connectors": {
      const connectors = [...command.payload.connectors].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      if (same(instance.connectors, connectors)) return { kind: "drop", reason: "unchanged" };
      return accept([
        {
          event: {
            type: "instance.connectorsChanged",
            payload: { instanceId: instance.id, connectors },
          },
        },
      ]);
    }
    case "instance.localMcp": {
      const servers = [...command.payload.servers].sort((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      );
      if (same(instance.localMcp, servers)) return { kind: "drop", reason: "unchanged" };
      return accept([
        {
          event: {
            type: "instance.localMcpChanged",
            payload: { instanceId: instance.id, servers },
          },
        },
      ]);
    }
    case "instance.limits":
      if (same(instance.limits, command.payload.limits))
        return { kind: "drop", reason: "unchanged" };
      return accept([{ event: { type: "instance.limitsUpdated", payload: command.payload } }]);
  }
}

export function decideHandoffDone(
  payload: Extract<InternalCommand, { type: "thread.handoffDone" }>["payload"],
  read: ReadModel,
): Decision {
  const thread = read.thread(payload.threadId);
  if (!thread?.handoffPending) return { kind: "drop", reason: "no handoff pending" };
  return accept([
    threadEvent(thread, { type: "thread.handoffDone", payload: { threadId: thread.id } }),
  ]);
}
