import type { ThemesConnection } from "@codeforge/contracts";
import { useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { mcpConfig } from "../../theme/mcpConfig.ts";
import { copyText } from "../copyText.ts";
import { useCall } from "../workspace/useCall.ts";
import { SettingRow, SettingsSection } from "./settingRow.tsx";

/**
 * Settings › Appearance › Themes from other apps (decision 369): where any app's agent can drop
 * a theme, the themes MCP server for Claude Desktop and other MCP clients, for admins.
 */
export function ThemeSharingSection() {
  const client = useClient();
  const loaded = useCall<ThemesConnection>("themes.connection", {}, "themes");
  const [latest, setLatest] = useState<ThemesConnection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const info = latest ?? loaded.data;
  const state = info?.claudeDesktop;
  const canConnect = state === "not-connected" || state === "outdated";

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      setLatest((await client.call("themes.connectClaudeDesktop", {})) as ThemesConnection);
    } catch (e) {
      setError(e instanceof Error ? e.message : errorText("internal"));
    } finally {
      setBusy(false);
    }
  };
  useAction("themes.connectClaudeDesktop", () => void connect(), { enabled: canConnect });

  const copy = async (what: string, text: string) => {
    if (await copyText(text)) setCopied(what);
  };

  if (!info) return null;
  return (
    <SettingsSection title={t("themeShare.section")}>
      <SettingRow
        id="themes-folder"
        title={t("themeShare.folder")}
        hint={info.folder}
        info={t("themeShare.folderHint")}
      >
        <Button type="button" size="sm" onClick={() => void copy("folder", info.folder)}>
          {copied === "folder" ? t("themeShare.copied") : t("themeShare.copyPath")}
        </Button>
      </SettingRow>
      <SettingRow
        id="themes-claude-desktop"
        title={t("themeShare.claudeDesktop")}
        hint={error ?? t(`themeShare.state.${state ?? "not-installed"}`)}
        info={t("themeShare.claudeDesktopHint")}
      >
        {canConnect && (
          <Button type="button" size="sm" disabled={busy} onClick={() => void connect()}>
            {t(state === "outdated" ? "themeShare.update" : "themeShare.connect")}
          </Button>
        )}
      </SettingRow>
      <SettingRow
        id="themes-mcp"
        title={t("themeShare.otherApps")}
        hint={t("themeShare.otherAppsLine")}
        info={t("themeShare.otherAppsHint")}
      >
        <Button type="button" size="sm" onClick={() => void copy("mcp", mcpConfig(info.mcp))}>
          {copied === "mcp" ? t("themeShare.copied") : t("themeShare.copyConfig")}
        </Button>
      </SettingRow>
    </SettingsSection>
  );
}
