import type { RuntimeMode, StartIn } from "@codeforge/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Input } from "~/components/ui/input.tsx";
import { ItemGroup } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { useCan } from "../../client.tsx";
import { t } from "../../i18n/t.ts";
import { ModelDefaultPicker } from "../ModelDefaultPicker.tsx";
import { Picker } from "../Picker.tsx";
import { useServerSettings } from "./serverSettings.ts";
import { MODE_OPTIONS, SettingRow, START_OPTIONS } from "./settingRow.tsx";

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
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("settings.threads")}</PageTitle>
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        {error && <FieldError>{error}</FieldError>}
        {settings && (
          <ItemGroup>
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
          </ItemGroup>
        )}
      </div>
    </div>
  );
}
