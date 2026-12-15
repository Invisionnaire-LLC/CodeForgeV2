import type {
  CommandPayload,
  InstanceId,
  ModelDefault,
  ModelSelection,
  RuntimeMode,
  StartIn,
} from "@codeforge/contracts";
import type { InstanceLookup, ThreadDefaults } from "../commands.ts";
import type { ProjectRecord } from "../ports.ts";

export interface NewThread {
  instanceId: InstanceId;
  modelSelection: ModelSelection;
  runtimeMode: RuntimeMode;
  startIn: StartIn;
}

const MODE_ORDER: readonly RuntimeMode[] = ["supervised", "auto-edit", "full-access"];

/**
 * What a new thread starts with (decision 246). The account: one picked on purpose, else the
 * project's default, the server's default, the open thread's, the server's own choice. The
 * model and effort come with a default only on that default's account. When the account was
 * not picked on purpose and is out of usage, the fallback takes its place.
 */
export function resolveNewThread(input: {
  payload: CommandPayload<"thread.create">;
  project: ProjectRecord;
  defaults: ThreadDefaults;
  instances: InstanceLookup;
  now: number;
}): NewThread {
  const { payload, project, defaults, instances, now } = input;
  const usable = (id: InstanceId) => {
    const instance = instances.get(id);
    return Boolean(instance?.enabled && instance.available);
  };
  const outOfUsage = (id: InstanceId) =>
    instances.get(id)?.limits?.some((l) => l.exceeded && (l.resetAt === null || l.resetAt > now)) ??
    false;

  const own = project.threadDefaults;
  const projectModel: ModelDefault | null = project.defaultInstanceId
    ? {
        instanceId: project.defaultInstanceId,
        model: own?.model ?? null,
        effort: own?.effort ?? null,
      }
    : null;
  const preset = [projectModel, defaults.model].find((d) => d && usable(d.instanceId)) ?? null;

  let chosen: ModelDefault;
  if (payload.instanceId) {
    chosen =
      preset?.instanceId === payload.instanceId
        ? preset
        : { instanceId: payload.instanceId, model: null, effort: null };
  } else {
    const hint = payload.openInstanceId && usable(payload.openInstanceId);
    chosen = preset ?? {
      instanceId: hint && payload.openInstanceId ? payload.openInstanceId : instances.defaultId,
      model: null,
      effort: null,
    };
    const fallback = defaults.fallback;
    if (
      fallback &&
      fallback.instanceId !== chosen.instanceId &&
      outOfUsage(chosen.instanceId) &&
      usable(fallback.instanceId) &&
      !outOfUsage(fallback.instanceId)
    ) {
      chosen = fallback;
    }
  }

  const listed = instances.get(chosen.instanceId)?.models;
  const dropped = chosen.model !== null && listed && !listed.includes(chosen.model);

  const wanted = own?.runtimeMode ?? defaults.runtimeMode;
  const ceiling = payload.modeCeiling ?? "full-access";
  const runtimeMode = MODE_ORDER.indexOf(wanted) > MODE_ORDER.indexOf(ceiling) ? ceiling : wanted;

  return {
    instanceId: chosen.instanceId,
    modelSelection: {
      model: dropped ? null : chosen.model,
      effort: dropped ? null : chosen.effort,
      agentMode: null,
    },
    runtimeMode,
    startIn: own?.startIn ?? defaults.startIn,
  };
}
