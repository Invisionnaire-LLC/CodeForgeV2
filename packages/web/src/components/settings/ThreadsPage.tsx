import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { FolderGit2, FolderOpen, PencilLine, ShieldCheck, Zap } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { ModelDefaultPicker } from "../ModelDefaultPicker.tsx";
import { Picker } from "../Picker.tsx";
import { useServerSettings } from "./serverSettings.ts";

export const MODE_OPTIONS = [
  { value: "supervised", label: "mode.supervised", Icon: ShieldCheck },
  { value: "auto-edit", label: "mode.auto-edit", Icon: PencilLine },
  { value: "full-access", label: "mode.full-access", Icon: Zap },
] as const satisfies readonly { value: RuntimeMode; label: string; Icon: unknown }[];

export const START_OPTIONS = [
  { value: "project", label: "threads.startIn.project", Icon: FolderOpen },
  { value: "worktree", label: "threads.startIn.worktree", Icon: FolderGit2 },
] as const satisfies readonly { value: StartIn; label: string; Icon: unknown }[];

/** A setting's name and what it does, beside its control. */
export function SettingRow(props: { title: string; hint: string; children: ReactNode }) {
  return (
    <li className="account-row">
      <span>
        <span className="account-title">{props.title}</span>
        <span className="small muted setting-hint">{props.hint}</span>
      </span>
      {props.children}
    </li>
  );
}

/** What new threads start with, server-wide (decision 246); a project can set its own. */
export function ThreadsPage() {
  const admin = useCan("admin");
  const { settings, error, change } = useServerSettings();
  const [folder, setFolder] = useState("");
  useEffect(() => setFolder(settings?.worktreeBaseDir ?? ""), [settings?.worktreeBaseDir]);
  const saveFolder = (e: FormEvent) => {
    e.preventDefault();
    void change({ worktreeBaseDir: folder.trim() || null });
  };

  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("settings.threads")}</h1>
      </header>
      <div className="settings-body">
        {error && <p className="field-error small">{error}</p>}
        {settings && (
          <ul className="account-list">
            <SettingRow title={t("threads.defaultModel")} hint={t("threads.defaultModelHint")}>
              <ModelDefaultPicker
                value={settings.newThreadModel}
                noneLabel={t("threads.none")}
                disabled={!admin}
                onChange={(next) => void change({ newThreadModel: next })}
              />
            </SettingRow>
            <SettingRow title={t("threads.fallbackModel")} hint={t("threads.fallbackModelHint")}>
              <ModelDefaultPicker
                value={settings.fallbackModel}
                noneLabel={t("threads.none")}
                disabled={!admin}
                onChange={(next) => void change({ fallbackModel: next })}
              />
            </SettingRow>
            <SettingRow title={t("threads.mode")} hint={t("threads.modeHint")}>
              <Picker
                label={t("threads.mode")}
                value={settings.newThreadRuntimeMode}
                disabled={!admin}
                options={MODE_OPTIONS.map(({ value, label, Icon }) => ({
                  value,
                  label: t(label),
                  icon: <Icon size={14} aria-hidden="true" />,
                }))}
                onChange={(mode) => void change({ newThreadRuntimeMode: mode as RuntimeMode })}
              />
            </SettingRow>
            <SettingRow title={t("threads.startIn")} hint={t("threads.startInHint")}>
              <Picker
                label={t("threads.startIn")}
                value={settings.newThreadStartIn}
                disabled={!admin}
                options={START_OPTIONS.map(({ value, label, Icon }) => ({
                  value,
                  label: t(label),
                  icon: <Icon size={14} aria-hidden="true" />,
                }))}
                onChange={(where) => void change({ newThreadStartIn: where as StartIn })}
              />
            </SettingRow>
            <SettingRow title={t("threads.worktreeDir")} hint={t("threads.worktreeDirHint")}>
              <form className="icon-label" onSubmit={saveFolder}>
                <input
                  className="input input-small"
                  value={folder}
                  disabled={!admin}
                  placeholder={t("threads.worktreeDirPlaceholder")}
                  aria-label={t("threads.worktreeDir")}
                  onChange={(e) => setFolder(e.target.value)}
                />
                <button
                  type="submit"
                  className="button button-small"
                  disabled={!admin || folder.trim() === (settings.worktreeBaseDir ?? "")}
                >
                  {t("threads.save")}
                </button>
              </form>
            </SettingRow>
          </ul>
        )}
      </div>
    </div>
  );
}
