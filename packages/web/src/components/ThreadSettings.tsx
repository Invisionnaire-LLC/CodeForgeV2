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
  ChevronRight,
  ChevronsRight,
  Cpu,
  LockKeyholeOpen,
  type LucideIcon,
  PencilLine,
  Shield,
  ShieldCheck,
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
  "full-access": LockKeyholeOpen,
};

const trigger = "border-transparent px-1.5 text-[12px] font-medium";
const compact = `${trigger} @max-[30rem]:[&>span:last-child]:hidden`;

/**
 * Account, model, effort, speed and mode for the thread, driven by what the account declares: modes it
 * cannot enforce are not offered, and a stored one it no longer offers shows as supervised (S43).
 */
export function useThreadSettings(thread: ThreadView, busy: boolean) {
  const client = useClient();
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
  const hasEffort = model && model.efforts.length > 0;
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
  const effortIcon = (
    <svg
      className="@max-[22rem]:hidden"
      width="15"
      height="15"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        d="M2 14v-2m4 2V9m4 5V6m4 8V2"
      />
    </svg>
  );
  const speedIcon = <ChevronsRight className="@max-[22rem]:hidden" size={16} aria-hidden="true" />;
  const agentIcon = <Shield size={14} aria-hidden="true" />;
  const defaultSpeed = ownSpeed?.label ?? t("model.speedStandard");
  const fast = speed ? speed !== STANDARD_SPEED : !!ownSpeed;
  const header = (
    <>
      <div className="flex items-center rounded-t-[15px] border-b border-border bg-secondary px-2 py-1.5">
        <Picker
          className={`${compact} opacity-90`}
          hideChevron
          label={t("account.label")}
          value={instance.id}
          disabled={busy}
          hint={busy ? t("account.busy") : undefined}
          options={instances
            .filter((i) => i.id === instance.id || (i.enabled && i.available))
            .map((i) => ({
              value: i.id,
              label: i.label,
              icon: <AccountIcon account={i} size={16} />,
            }))}
          onChange={(id) => {
            const target = instances.find((i) => i.id === id);
            if (target) switchTo(target);
          }}
        />
        <ChevronRight size={13} className="flex-none text-muted-foreground" aria-hidden="true" />
        <Picker
          className={`${trigger} font-semibold`}
          buttonIcon={false}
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
        <span className="flex-1" />
        {hasEffort && (
          <Picker
            hideChevron
            className={`${trigger} capitalize`}
            buttonLabel={thread.modelSelection.effort ?? model.defaultEffort ?? undefined}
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
              ...model.efforts.map((effort) => ({
                value: effort,
                label: effort,
                icon: effortIcon,
              })),
            ]}
            onChange={(effort) => setModel(model.id, effort || null)}
          />
        )}
        {speeds.length > 0 && (
          <>
            {hasEffort && <span className="mx-1 h-3 w-px bg-muted-foreground opacity-50" />}
            <Picker
              hideChevron
              className={fast ? `${trigger} text-success` : trigger}
              buttonLabel={speed ? undefined : defaultSpeed}
              label={t("model.speed")}
              hint={t("model.speedHint")}
              value={speed ?? ""}
              options={[
                {
                  value: "",
                  label: t("model.speedDefault", {
                    speed: defaultSpeed,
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
          </>
        )}
      </div>
      {thread.handoffPending && <Badge>{t("account.handoffPending")}</Badge>}
      {error && <FieldError className="px-3">{error}</FieldError>}
    </>
  );
  const access = (
    <>
      {agentModes.length > 0 && (
        <Picker
          hideChevron
          className={compact}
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
          hideChevron
          className={mode === "full-access" ? `${trigger} text-warning` : trigger}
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
    </>
  );
  return { header, access };
}
