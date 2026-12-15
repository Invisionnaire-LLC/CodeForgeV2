import {
  continuesConversation,
  type InstanceView,
  type ModelSelection,
  offersSpeed,
  type RuntimeMode,
  STANDARD_SPEED,
  selectedModel,
  speedFor,
  type ThreadView,
} from "@codeforge/contracts";
import {
  Cpu,
  FastForward,
  Gauge,
  type LucideIcon,
  PencilLine,
  Shield,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { useClient, useShell } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { AccountIcon } from "./AccountIcon.tsx";
import { Picker } from "./Picker.tsx";
import { pickerModels } from "./pickerModels.ts";

const MODES: readonly RuntimeMode[] = ["supervised", "auto-edit", "full-access"];
/** Asks first, edits on its own, does anything on its own. */
const MODE_ICONS: Record<RuntimeMode, LucideIcon> = {
  supervised: ShieldCheck,
  "auto-edit": PencilLine,
  "full-access": Zap,
};

/**
 * Account, model, effort, speed and mode for the thread, driven by what the account declares: modes it
 * cannot enforce are not offered, and a stored one it no longer offers shows as supervised (S43).
 */
export function ThreadSettingsBar(props: { thread: ThreadView; busy: boolean }) {
  const client = useClient();
  const { thread } = props;
  const instances = useShell((s) => s.instances);
  const instance = instances.find((i) => i.id === thread.instanceId);
  const [error, setError] = useState<string | null>(null);
  if (!instance) return null;

  const models = pickerModels(instance, thread.modelSelection.model);
  const model = models.find((m) => m.id === thread.modelSelection.model);
  const modes = MODES.filter((m) => instance.capabilities.runtimeModes.includes(m));
  const mode = modes.includes(thread.runtimeMode) ? thread.runtimeMode : "supervised";

  const run = async (result: Promise<{ status: string; error?: { code: string } }>) => {
    const r = await result;
    setError(r.status === "rejected" && r.error ? errorText(r.error.code) : null);
  };
  const agentModes = instance.catalog?.agentModes ?? [];
  const agentDefault = agentModes.find((m) => m.id === instance.catalog?.defaultAgentMode);
  const select = (changes: Partial<ModelSelection>) =>
    void run(
      client.command("thread.setModel", {
        threadId: thread.id,
        modelSelection: { ...thread.modelSelection, ...changes },
      }),
    );
  const { speed } = thread.modelSelection;
  const setModel = (modelId: string | null, effort: string | null) => {
    const next = selectedModel(instance.catalog, modelId);
    select({
      model: modelId,
      effort,
      speed: speed && offersSpeed(next, speed) ? speed : null,
    });
  };
  // With no model chosen the account's default runs, and its speed still costs usage.
  const runsOn = selectedModel(instance.catalog, thread.modelSelection.model);
  const speeds = runsOn?.speeds ?? [];
  // What "Default" runs at: the account's own speed, else the one the Codex config gives.
  const accountSpeed = speedFor({ model: thread.modelSelection.model }, instance);
  const ownSpeed = speeds.find((s) => s.id === (accountSpeed ?? runsOn?.defaultSpeed));
  const switchTo = (target: InstanceView) => {
    // Say what is lost before moving (S42): another provider means a summarized handoff; an
    // account of the same provider continues the conversation (decision 263).
    const hasHistory = thread.lastActivityAt > thread.createdAt;
    if (
      hasHistory &&
      !continuesConversation(instance, target) &&
      !window.confirm(t("account.switchHandoff", { account: target.label }))
    ) {
      return;
    }
    void run(client.command("thread.setInstance", { threadId: thread.id, instanceId: target.id }));
  };

  const modelIcon = <Cpu size={14} aria-hidden="true" />;
  const effortIcon = <Gauge size={14} aria-hidden="true" />;
  const speedIcon = <FastForward size={14} aria-hidden="true" />;
  const agentIcon = <Shield size={14} aria-hidden="true" />;
  return (
    <>
      <Picker
        quiet
        label={t("account.label")}
        value={instance.id}
        disabled={props.busy}
        hint={props.busy ? t("account.busy") : undefined}
        options={instances
          .filter((i) => i.id === instance.id || (i.enabled && i.available))
          .map((i) => ({
            value: i.id,
            label: i.label,
            icon: <AccountIcon account={i} size={14} />,
          }))}
        onChange={(id) => {
          const target = instances.find((i) => i.id === id);
          if (target) switchTo(target);
        }}
      />
      <Picker
        quiet
        label={t("model.label")}
        value={thread.modelSelection.model ?? ""}
        options={[
          { value: "", label: t("model.default"), icon: modelIcon },
          ...models.map((m) => ({
            value: m.id,
            label: m.label,
            icon: modelIcon,
            hint: m.isDefault ? t("model.isDefault") : undefined,
          })),
        ]}
        onChange={(id) => setModel(id || null, null)}
      />
      {model && model.efforts.length > 0 && (
        <Picker
          quiet
          label={t("model.effort")}
          value={thread.modelSelection.effort ?? ""}
          options={[
            {
              value: "",
              label: model.defaultEffort
                ? t("model.effortDefault", { effort: model.defaultEffort })
                : t("model.default"),
              icon: effortIcon,
            },
            ...model.efforts.map((effort) => ({ value: effort, label: effort, icon: effortIcon })),
          ]}
          onChange={(effort) => setModel(model.id, effort || null)}
        />
      )}
      {speeds.length > 0 && (
        <Picker
          quiet
          label={t("model.speed")}
          hint={t("model.speedHint")}
          value={speed ?? ""}
          options={[
            {
              value: "",
              label: t("model.speedDefault", {
                speed: ownSpeed?.label ?? t("model.speedStandard"),
              }),
              hint: t(accountSpeed ? "model.speedAccountHint" : "model.speedDefaultHint"),
              icon: speedIcon,
            },
            { value: STANDARD_SPEED, label: t("model.speedStandard"), icon: speedIcon },
            ...speeds.map((s) => ({
              value: s.id,
              label: s.label,
              icon: speedIcon,
              hint: s.description || undefined,
            })),
          ]}
          onChange={(id) => select({ speed: id || null })}
        />
      )}
      {agentModes.length > 0 && (
        <Picker
          quiet
          label={t("mode.label")}
          hint={t("mode.hint.agent")}
          value={thread.modelSelection.agentMode ?? ""}
          options={[
            {
              value: "",
              label: agentDefault
                ? t("mode.agentDefault", { mode: agentDefault.label })
                : t("model.default"),
              icon: agentIcon,
            },
            ...agentModes.map((m) => ({
              value: m.id,
              label: m.label,
              icon: agentIcon,
              hint: m.description || undefined,
            })),
          ]}
          onChange={(id) => select({ agentMode: id || null })}
        />
      )}
      {modes.length > 1 && (
        <Picker
          quiet
          label={t("mode.label")}
          hint={t(`mode.hint.${instance.kind === "codex" ? "codex" : "default"}`)}
          value={mode}
          options={modes.map((m) => {
            const Icon = MODE_ICONS[m];
            return { value: m, label: t(`mode.${m}`), icon: <Icon size={14} aria-hidden="true" /> };
          })}
          onChange={(m) =>
            void run(
              client.command("thread.setRuntimeMode", {
                threadId: thread.id,
                runtimeMode: m as RuntimeMode,
              }),
            )
          }
        />
      )}
      {thread.handoffPending && <Badge>{t("account.handoffPending")}</Badge>}
      {error && <FieldError as="span">{error}</FieldError>}
    </>
  );
}
