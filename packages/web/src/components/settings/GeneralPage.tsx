import { ServiceCallError } from "@codeforge/client-runtime";
import type { EnvironmentSettings } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { FieldError } from "~/components/ui/field.tsx";
import { Switch } from "~/components/ui/switch.tsx";
import { useCan, useClient, useConnection } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import { SettingRow, SettingsFrame, SettingsSection } from "./settingRow.tsx";

/** Server-wide switches the user may change from here (14, settings keys). */
const TOGGLES = [
  {
    id: "title-generation",
    key: "titleGeneration",
    label: "settings.titleGeneration",
    line: "settings.titleGenerationLine",
    hint: "settings.titleGenerationHint",
  },
  {
    id: "commit-messages",
    key: "commitMessageGeneration",
    label: "settings.commitMessageGeneration",
    line: "settings.commitMessageGenerationLine",
    hint: "settings.commitMessageGenerationHint",
  },
] as const;

export function GeneralPage() {
  const client = useClient();
  const admin = useCan("admin");
  const live = useConnection((s) => s.status === "live");
  const [settings, setSettings] = useState<EnvironmentSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!live) return;
    client.call("settings.get", {}).then(
      (r) => setSettings(r as EnvironmentSettings),
      (e: unknown) => setError(errorText(e instanceof ServiceCallError ? e.code : "internal")),
    );
  }, [client, live]);
  const change = async (key: (typeof TOGGLES)[number]["key"], value: boolean) => {
    setError(null);
    try {
      setSettings(
        (await client.call("settings.set", { values: { [key]: value } })) as EnvironmentSettings,
      );
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  return (
    <SettingsFrame title={t("settings.general")}>
      {error && <FieldError>{error}</FieldError>}
      {settings && (
        <SettingsSection title={t("settings.section.agent")}>
          {TOGGLES.map((toggle) => (
            <SettingRow
              key={toggle.key}
              id={toggle.id}
              title={t(toggle.label)}
              hint={t(toggle.line)}
              info={t(toggle.hint)}
            >
              <Switch
                checked={settings[toggle.key]}
                disabled={!admin}
                aria-label={t(toggle.label)}
                onChange={(e) => void change(toggle.key, e.target.checked)}
              />
            </SettingRow>
          ))}
        </SettingsSection>
      )}
    </SettingsFrame>
  );
}
