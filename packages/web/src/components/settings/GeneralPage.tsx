import { ServiceCallError } from "@codeforge/client-runtime";
import type { EnvironmentSettings } from "@codeforge/contracts";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useCan, useClient, useConnection } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";

/** Server-wide switches the user may change from here (14, settings keys). */
const TOGGLES = [
  {
    key: "titleGeneration",
    label: "settings.titleGeneration",
    hint: "settings.titleGenerationHint",
  },
  {
    key: "commitMessageGeneration",
    label: "settings.commitMessageGeneration",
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
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("settings.title")}</h1>
      </header>
      <div className="settings-body">
        <nav className="settings-links" aria-label={t("settings.more")}>
          <Link to="/settings/appearance" className="link-button">
            {t("theme.title")}
          </Link>
          <Link to="/settings/keybindings" className="link-button">
            {t("keybindings.title")}
          </Link>
        </nav>
        {error && <p className="field-error small">{error}</p>}
        {settings && (
          <ul className="account-list">
            {TOGGLES.map((toggle) => (
              <li key={toggle.key} className="account-row">
                <label className="setting-toggle">
                  <input
                    type="checkbox"
                    checked={settings[toggle.key]}
                    disabled={!admin}
                    onChange={(e) => void change(toggle.key, e.target.checked)}
                  />
                  <span>
                    <span className="account-title">{t(toggle.label)}</span>
                    <span className="small muted setting-hint">{t(toggle.hint)}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
