import type { InstanceView, ModelSelection, RuntimeMode, ThreadView } from "@codeforge/contracts";
import { useState } from "react";
import { useClient, useShell } from "../client.tsx";
import { compactCount, errorText, t } from "../i18n/t.ts";

const MODES: readonly RuntimeMode[] = ["supervised", "auto-edit", "full-access"];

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

  return (
    <div className="thread-settings">
      <label className="setting">
        <span className="small muted">{t("account.label")}</span>
        <select
          className="input input-small"
          value={instance.id}
          disabled={props.busy}
          title={props.busy ? t("account.busy") : undefined}
          onChange={(e) => {
            const target = instances.find((i) => i.id === e.target.value);
            if (target) switchTo(target);
          }}
        >
          {instances
            .filter((i) => i.id === instance.id || (i.enabled && i.available))
            .map((i) => (
              <option key={i.id} value={i.id}>
                {i.label}
              </option>
            ))}
        </select>
      </label>
      <label className="setting">
        <span className="small muted">{t("model.label")}</span>
        <select
          className="input input-small"
          value={thread.modelSelection.model ?? ""}
          onChange={(e) => setModel(e.target.value || null, null)}
        >
          <option value="">{t("model.default")}</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
              {m.isDefault ? ` (${t("model.isDefault")})` : ""}
            </option>
          ))}
        </select>
      </label>
      {model && model.efforts.length > 0 && (
        <label className="setting">
          <span className="small muted">{t("model.effort")}</span>
          <select
            className="input input-small"
            value={thread.modelSelection.effort ?? ""}
            onChange={(e) => setModel(model.id, e.target.value || null)}
          >
            <option value="">
              {model.defaultEffort
                ? t("model.effortDefault", { effort: model.defaultEffort })
                : t("model.default")}
            </option>
            {model.efforts.map((effort) => (
              <option key={effort} value={effort}>
                {effort}
              </option>
            ))}
          </select>
        </label>
      )}
      {agentModes.length > 0 && (
        <label className="setting">
          <span className="small muted">{t("mode.label")}</span>
          <select
            className="input input-small"
            value={thread.modelSelection.agentMode ?? ""}
            title={t("mode.hint.agent")}
            onChange={(e) => select({ agentMode: e.target.value || null })}
          >
            <option value="">
              {agentDefault
                ? t("mode.agentDefault", { mode: agentDefault.label })
                : t("model.default")}
            </option>
            {agentModes.map((m) => (
              <option key={m.id} value={m.id} title={m.description || undefined}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      {modes.length > 1 && (
        <label className="setting">
          <span className="small muted">{t("mode.label")}</span>
          <select
            className="input input-small"
            value={mode}
            title={t(`mode.hint.${instance.kind === "codex" ? "codex" : "default"}`)}
            onChange={(e) =>
              void run(
                client.command("thread.setRuntimeMode", {
                  threadId: thread.id,
                  runtimeMode: e.target.value as RuntimeMode,
                }),
              )
            }
          >
            {modes.map((m) => (
              <option key={m} value={m}>
                {t(`mode.${m}`)}
              </option>
            ))}
          </select>
        </label>
      )}
      {thread.handoffPending && <span className="chip">{t("account.handoffPending")}</span>}
      {error && <span className="field-error small">{error}</span>}
    </div>
  );
}
