import type { InstanceView, ModelSelection, RuntimeMode, ThreadView } from "@codeforge/contracts";
import { Cpu, Gauge, type LucideIcon, PencilLine, Shield, ShieldCheck, Zap } from "lucide-react";
import { useState } from "react";
import { useClient, useShell } from "../client.tsx";
import { compactCount, errorText, t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { Picker } from "./Picker.tsx";

const MODES: readonly RuntimeMode[] = ["supervised", "auto-edit", "full-access"];
/** Asks first, edits on its own, does anything on its own. */
const MODE_ICONS: Record<RuntimeMode, LucideIcon> = {
  supervised: ShieldCheck,
  "auto-edit": PencilLine,
  "full-access": Zap,
};

/** How full the provider's context window is: amber from 80%, red from 90% (10). */
export function ContextMeter(props: { thread: ThreadView }) {
  const context = props.thread.context;
  if (!context) return null;
  const share = context.limit ? Math.min(1, context.used / context.limit) : null;
  const level =
    share === null ? "" : share >= 0.9 ? " meter-red" : share >= 0.8 ? " meter-amber" : "";
  const label = context.limit
    ? `${compactCount(context.used)} / ${compactCount(context.limit)}`
    : compactCount(context.used);
  return (
    <span
      className={`context-meter${level}`}
      title={t("context.tooltip", {
        used: context.used.toLocaleString(),
        limit: context.limit ? context.limit.toLocaleString() : "?",
      })}
    >
      <span className="context-label small muted">{t("context.label")}</span>
      {share !== null && (
        <span className="meter" aria-hidden="true">
          <span className="meter-fill" style={{ width: `${Math.round(share * 100)}%` }} />
        </span>
      )}
      <span className="small">{label}</span>
    </span>
  );
}

/**
 * Account, model, effort and mode for the thread, driven by what the account declares: modes it
 * cannot enforce are not offered, and a stored one it no longer offers shows as supervised (S43).
 */
export function ThreadSettingsBar(props: { thread: ThreadView; busy: boolean }) {
  const client = useClient();
  const { thread } = props;
  const instances = useShell((s) => s.instances);
  const instance = instances.find((i) => i.id === thread.instanceId);
  const [error, setError] = useState<string | null>(null);
  if (!instance) return null;

  const models = instance.catalog?.models ?? [];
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
  const setModel = (modelId: string | null, effort: string | null) =>
    select({ model: modelId, effort });
  const switchTo = (target: InstanceView) => {
    // Say what is lost before moving (S42): another home means a summarized handoff.
    const sameStore =
      target.kind === instance.kind && (target.homeDir ?? "") === (instance.homeDir ?? "");
    const hasHistory = thread.lastActivityAt > thread.createdAt;
    if (
      hasHistory &&
      !sameStore &&
      !window.confirm(t("account.switchHandoff", { account: target.label }))
    ) {
      return;
    }
    void run(client.command("thread.setInstance", { threadId: thread.id, instanceId: target.id }));
  };

  const modelIcon = <Cpu size={14} aria-hidden="true" />;
  const effortIcon = <Gauge size={14} aria-hidden="true" />;
  const agentIcon = <Shield size={14} aria-hidden="true" />;
  return (
    <div className="thread-settings">
      <Picker
        label={t("account.label")}
        value={instance.id}
        disabled={props.busy}
        hint={props.busy ? t("account.busy") : undefined}
        options={instances
          .filter((i) => i.id === instance.id || (i.enabled && i.available))
          .map((i) => ({
            value: i.id,
            label: i.label,
            icon: <ProviderIcon kind={i.kind} size={14} />,
          }))}
        onChange={(id) => {
          const target = instances.find((i) => i.id === id);
          if (target) switchTo(target);
        }}
      />
      <Picker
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
      {agentModes.length > 0 && (
        <Picker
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
      {thread.handoffPending && <span className="chip">{t("account.handoffPending")}</span>}
      {error && <span className="field-error small">{error}</span>}
    </div>
  );
}
