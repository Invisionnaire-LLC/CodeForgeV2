import type { ThemeTokens, ThemeView } from "@codeforge/contracts";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { useCan, useClient, useShell } from "../../client.tsx";
import { en, type MessageKey } from "../../i18n/en.ts";
import {
  chooseLanguage,
  LANGUAGES,
  type LanguageChoice,
  languageChoice,
  resolveLanguage,
} from "../../i18n/locale.ts";
import { errorText, t } from "../../i18n/t.ts";
import { BUILTIN_THEMES, useThemeState } from "../../theme/apply.ts";
import { DARK, LIGHT } from "../../theme/builtin.ts";
import { type ImportedTheme, importThemeFile, pairThemes } from "../../theme/importer.ts";
import { Dialog } from "../Dialog.tsx";
import { useDisplayPrefs } from "../useDisplayPrefs.ts";
import { RowIconsField } from "./RowIconsField.tsx";

/** A theme's thumbnail: a swatch of its colors (10, themes). */
export function Swatch(props: { tokens: ThemeTokens | null | undefined }) {
  const tk = props.tokens;
  if (!tk) return null;
  return (
    <span
      className="swatch"
      aria-hidden="true"
      style={{ background: tk.bg, borderColor: tk["card-border"] }}
    >
      <span className="swatch-card" style={{ background: tk.card }}>
        <span className="swatch-text" style={{ background: tk.text }} />
        <span className="swatch-accent" style={{ background: tk.accent }} />
      </span>
    </span>
  );
}

export function themeLabel(id: string, themes: readonly ThemeView[]): string {
  if (id === "system" || id === "light" || id === "dark") return t(`theme.${id}`);
  return themes.find((th) => th.id === id)?.name ?? id;
}

export function themeTokens(id: string, themes: readonly ThemeView[]): ThemeTokens | null {
  if (id === "light" || id === "system") return LIGHT;
  if (id === "dark") return DARK;
  const theme = themes.find((th) => th.id === id);
  return theme ? (theme.dark ?? theme.light) : null;
}

const reasonText = (reason: string) => {
  const key = `theme.reason.${reason}`;
  return key in en ? t(key as MessageKey) : reason;
};

/** Import: check each file, preview, then install (S70). Nothing applies until installed. */
function ImportDialog(props: { files: File[]; onClose(): void }) {
  const client = useClient();
  const setPreview = useThemeState((s) => s.setPreview);
  const setDrafts = useThemeState((s) => s.setDrafts);
  const [results, setResults] = useState<{
    ok: ImportedTheme[];
    failed: { name: string; reason: string }[];
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    void Promise.all(
      props.files.map(async (file) => ({
        name: file.name,
        result:
          file.size > 256 * 1024
            ? ({ ok: false, reason: "too-large" } as const)
            : importThemeFile(await file.text(), file.name),
      })),
    ).then((all) => {
      if (!current) return;
      const ok = pairThemes(all.flatMap((r) => (r.result.ok ? [r.result.imported] : [])));
      setDrafts(ok.map((item) => ({ ...item.theme, id: `preview:${item.theme.id}` })));
      setResults({
        ok,
        failed: all.flatMap((r) =>
          r.result.ok ? [] : [{ name: r.name, reason: r.result.reason }],
        ),
      });
    });
    return () => {
      current = false;
    };
  }, [props.files, setDrafts]);
  const close = () => {
    setPreview(null);
    setDrafts([]);
    props.onClose();
  };
  const install = async () => {
    if (!results) return;
    setBusy(true);
    for (const item of results.ok) {
      const result = await client.command("theme.install", { theme: item.theme });
      if (result.status === "rejected") {
        setError(result.error.message || errorText(result.error.code));
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    close();
  };
  return (
    <Dialog title={t("theme.importTitle")} onClose={close} wide>
      {!results && <p className="muted small">{t("theme.reading")}</p>}
      {results && (
        <ul className="account-list">
          {results.ok.map((item) => (
            <li key={item.theme.id} className="account-row">
              <span className="theme-row">
                <Swatch tokens={item.theme.dark ?? item.theme.light} />
                <span>
                  <strong>{item.theme.name}</strong>{" "}
                  <span className="small muted">
                    {[item.theme.light && t("theme.light"), item.theme.dark && t("theme.dark")]
                      .filter(Boolean)
                      .join(" + ")}
                  </span>
                  {item.fallbacks.length > 0 && (
                    <span className="small muted theme-note">
                      {t("theme.fallbacks", { count: item.fallbacks.length })}
                    </span>
                  )}
                  {item.lowContrast.length > 0 && (
                    <span className="small field-error theme-note">
                      {t("theme.lowContrast", { pairs: item.lowContrast.join(", ") })}
                    </span>
                  )}
                </span>
              </span>
              <span className="account-actions">
                <button
                  type="button"
                  className="button button-small"
                  onClick={() => setPreview(`preview:${item.theme.id}`)}
                >
                  {t("theme.preview")}
                </button>
              </span>
            </li>
          ))}
          {results.failed.map((f) => (
            <li key={f.name} className="account-row">
              <span>
                <strong>{f.name}</strong>{" "}
                <span className="small field-error">{reasonText(f.reason)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <p className="field-error small">{error}</p>}
      <div className="form-actions">
        <button type="button" className="button button-quiet" onClick={close}>
          {t("rollback.cancel")}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={!results || results.ok.length === 0 || busy}
          onClick={() => void install()}
        >
          {t("theme.install", { count: results?.ok.length ?? 0 })}
        </button>
      </div>
    </Dialog>
  );
}

/** Settings › Appearance: pick a theme for this client, import, uninstall (10, themes). */
/** This browser's language (M8); changing it reloads so every label is read again. */
function LanguagePicker() {
  const choice = languageChoice();
  const browser = resolveLanguage("system", navigator.languages);
  return (
    <label className="field-label language-picker">
      {t("language.label")}
      <select
        className="input input-small"
        value={choice}
        onChange={(e) => chooseLanguage(e.target.value as LanguageChoice)}
      >
        <option value="system">
          {t("language.system", { language: t(`language.${browser}`) })}
        </option>
        {LANGUAGES.map((language) => (
          <option key={language} value={language}>
            {t(`language.${language}`)}
          </option>
        ))}
      </select>
      <span className="field-hint">{t("language.hint")}</span>
    </label>
  );
}

/** What the timeline shows on this device (decision 212). */
function TimelineOptions() {
  const runUsage = useDisplayPrefs((s) => s.runUsage);
  const setRunUsage = useDisplayPrefs((s) => s.setRunUsage);
  const debug = useDisplayPrefs((s) => s.debug);
  const setDebug = useDisplayPrefs((s) => s.setDebug);
  const toolCallsOpen = useDisplayPrefs((s) => s.toolCallsOpen);
  const setToolCallsOpen = useDisplayPrefs((s) => s.setToolCallsOpen);
  return (
    <ul className="account-list" aria-label={t("display.timeline")}>
      <li className="account-row">
        <label className="setting-toggle">
          <input
            type="checkbox"
            checked={toolCallsOpen}
            onChange={(e) => setToolCallsOpen(e.target.checked)}
          />
          <span>
            <span className="account-title">{t("display.toolCalls")}</span>
            <span className="small muted setting-hint">{t("display.toolCallsHint")}</span>
          </span>
        </label>
      </li>
      <li className="account-row">
        <label className="setting-toggle">
          <input
            type="checkbox"
            checked={runUsage}
            onChange={(e) => setRunUsage(e.target.checked)}
          />
          <span>
            <span className="account-title">{t("display.runUsage")}</span>
            <span className="small muted setting-hint">{t("display.runUsageHint")}</span>
          </span>
        </label>
      </li>
      <li className="account-row">
        <RowIconsField />
      </li>
      <li className="account-row">
        <label className="setting-toggle">
          <input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} />
          <span>
            <span className="account-title">{t("display.debug")}</span>
            <span className="small muted setting-hint">{t("display.debugHint")}</span>
          </span>
        </label>
      </li>
    </ul>
  );
}

export function AppearancePage() {
  const client = useClient();
  const admin = useCan("admin");
  const themes = useShell((s) => s.themes);
  const { selected, select } = useThemeState();
  const input = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<File[] | null>(null);
  const onFiles = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length > 0) setImporting(files);
  };
  const uninstall = async (theme: ThemeView) => {
    if (!window.confirm(t("theme.uninstallConfirm", { name: theme.name }))) return;
    await client.command("theme.uninstall", { themeId: theme.id });
  };
  const ids = [...BUILTIN_THEMES, ...themes.map((th) => th.id)];
  return (
    <div className="settings-page">
      <header className="thread-header">
        <h1 className="thread-heading">{t("theme.title")}</h1>
        <span className="thread-header-spacer" />
        {admin && (
          <button
            type="button"
            className="button button-small"
            onClick={() => input.current?.click()}
          >
            {t("theme.import")}
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept=".json,.jsonc,application/json"
          multiple
          hidden
          onChange={onFiles}
        />
      </header>
      <div className="settings-body">
        <LanguagePicker />
        <TimelineOptions />
        <p className="small muted">{t("theme.scope")}</p>
        <ul className="account-list" aria-label={t("theme.title")}>
          {ids.map((id) => {
            const theme = themes.find((th) => th.id === id);
            return (
              <li key={id} className={`account-row${selected === id ? " theme-selected" : ""}`}>
                <label className="theme-row">
                  <input
                    type="radio"
                    name="theme"
                    checked={selected === id}
                    onChange={() => select(id)}
                  />
                  <Swatch tokens={themeTokens(id, themes)} />
                  <span>
                    <strong>{themeLabel(id, themes)}</strong>
                    {theme && (
                      <span className="small muted">
                        {" "}
                        {[theme.light && t("theme.light"), theme.dark && t("theme.dark")]
                          .filter(Boolean)
                          .join(" + ")}
                      </span>
                    )}
                  </span>
                </label>
                {theme && admin && (
                  <span className="account-actions">
                    <button
                      type="button"
                      className="button button-small button-danger"
                      onClick={() => void uninstall(theme)}
                    >
                      {t("theme.uninstall")}
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      {importing && <ImportDialog files={importing} onClose={() => setImporting(null)} />}
    </div>
  );
}
