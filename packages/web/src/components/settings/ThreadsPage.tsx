import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { ModelDefaultPicker } from "../ModelDefaultPicker.tsx";
import { Picker } from "../Picker.tsx";
import { useServerSettings } from "./serverSettings.ts";
import {
  MODE_OPTIONS,
  SettingRow,
  SettingsFrame,
  SettingsSection,
  START_OPTIONS,
} from "./settingRow.tsx";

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
    <SettingsFrame title={t("settings.threads")}>
      {error && <FieldError>{error}</FieldError>}
      {settings && (
        <SettingsSection title={t("settings.section.newThreads")}>
          <SettingRow
            id="default-model"
            title={t("threads.defaultModel")}
            hint={t("threads.defaultModelHint")}
          >
            <ModelDefaultPicker
              value={settings.newThreadModel}
              noneLabel={t("threads.none")}
              disabled={!admin}
              onChange={(next) => void change({ newThreadModel: next })}
            />
          </SettingRow>
          <SettingRow
            id="fallback-model"
            title={t("threads.fallbackModel")}
            hint={t("threads.fallbackModelHint")}
          >
            <ModelDefaultPicker
              value={settings.fallbackModel}
              noneLabel={t("threads.none")}
              disabled={!admin}
              onChange={(next) => void change({ fallbackModel: next })}
            />
          </SettingRow>
          <SettingRow id="mode" title={t("threads.mode")} hint={t("threads.modeHint")}>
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
          <SettingRow id="start-in" title={t("threads.startIn")} hint={t("threads.startInHint")}>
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
          <SettingRow
            id="worktree-dir"
            title={t("threads.worktreeDir")}
            hint={t("threads.worktreeDirHint")}
          >
            <form className="inline-flex items-center gap-1.5" onSubmit={saveFolder}>
              <Input
                size="sm"
                value={folder}
                disabled={!admin}
                placeholder={t("threads.worktreeDirPlaceholder")}
                aria-label={t("threads.worktreeDir")}
                onChange={(e) => setFolder(e.target.value)}
              />
              <Button
                type="submit"
                size="sm"
                disabled={!admin || folder.trim() === (settings.worktreeBaseDir ?? "")}
              >
                {t("threads.save")}
              </Button>
            </form>
          </SettingRow>
        </SettingsSection>
      )}
    </SettingsFrame>
  );
}
