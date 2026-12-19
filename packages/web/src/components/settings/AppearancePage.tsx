import type { ThemeView } from "@codeforge/contracts";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { NativeSelect } from "~/components/ui/input.tsx";
import { Item, ItemGroup } from "~/components/ui/item.tsx";
import { Switch } from "~/components/ui/switch.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient, useShell } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { en, type MessageKey } from "../../i18n/en.ts";
import {
  chooseLanguage,
  LANGUAGES,
  type LanguageChoice,
  languageChoice,
  resolveLanguage,
} from "../../i18n/locale.ts";
import { errorText, t } from "../../i18n/t.ts";
import { BUILTIN_THEMES, useThemeEffects, useThemeState } from "../../theme/apply.ts";
import { BUILTIN_VIEWS, DARK } from "../../theme/builtin.ts";
import { fileBase64, keepCarried, keepCarriedImages } from "../../theme/fontFiles.ts";
import {
  exportTheme,
  type ImportedTheme,
  importThemeFile,
  MAX_THEME_FILE,
  pairThemes,
} from "../../theme/importer.ts";
import {
  importedPreview,
  Swatch,
  themeLabel,
  themePreview,
  themeTokens,
} from "../../theme/swatch.tsx";
import { useDisplayPrefs } from "../useDisplayPrefs.ts";
import { RowIconsField } from "./RowIconsField.tsx";
import {
  InfoTip,
  SETTINGS_ROW,
  SettingRow,
  SettingsFrame,
  SettingsSection,
  StackedRow,
} from "./settingRow.tsx";
import { ThemeEditor } from "./ThemeEditor.tsx";
import { ThemeSharingSection } from "./ThemeSharing.tsx";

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
          file.size > MAX_THEME_FILE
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
      let theme = item.theme;
      if (item.carried) {
        const fonts = await keepCarried(item.carried, theme.fonts ?? []);
        if (!fonts) {
          setError(t("theme.fontFailed"));
          setBusy(false);
          return;
        }
        theme = { ...theme, fonts };
      }
      if (item.carriedImages) {
        const images = await keepCarriedImages(item.carriedImages, theme.images ?? []);
        if (!images) {
          setError(t("theme.imageFailed"));
          setBusy(false);
          return;
        }
        theme = { ...theme, images };
      }
      const result = await client.command("theme.install", { theme });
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
    <Dialog onClose={close} size="wide">
      <DialogTitle>{t("theme.importTitle")}</DialogTitle>
      {!results && <p className="text-muted-foreground text-[12px]">{t("theme.reading")}</p>}
      {results && (
        <ItemGroup>
          {results.ok.map((item) => (
            <Item key={item.theme.id}>
              <span className="inline-flex items-center gap-2.5">
                <Swatch
                  tokens={item.theme.dark ?? item.theme.light}
                  preview={importedPreview(item)}
                  large
                />
                <span>
                  <strong>{item.theme.name}</strong>{" "}
                  <span className="text-[12px] text-muted-foreground">
                    {[item.theme.light && t("theme.light"), item.theme.dark && t("theme.dark")]
                      .filter(Boolean)
                      .join(" + ")}
                  </span>
                  {item.fallbacks.length > 0 && (
                    <span className="text-[12px] text-muted-foreground block">
                      {t("theme.fallbacks", { count: item.fallbacks.length })}
                    </span>
                  )}
                  {item.lowContrast.length > 0 && (
                    <FieldError as="span" className="block">
                      {t("theme.lowContrast", { pairs: item.lowContrast.join(", ") })}
                    </FieldError>
                  )}
                </span>
              </span>
              <span className="flex max-w-[45%] flex-wrap content-start justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setPreview(`preview:${item.theme.id}`)}
                >
                  {t("theme.preview")}
                </Button>
              </span>
            </Item>
          ))}
          {results.failed.map((f) => (
            <Item key={f.name}>
              <span>
                <strong>{f.name}</strong> <FieldError as="span">{reasonText(f.reason)}</FieldError>
              </span>
            </Item>
          ))}
        </ItemGroup>
      )}
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={close}>
          {t("rollback.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={!results || results.ok.length === 0 || busy}
          onClick={() => void install()}
        >
          {t("theme.install", { count: results?.ok.length ?? 0 })}
        </Button>
      </FieldActions>
    </Dialog>
  );
}

/** Saves a theme as a CodeForge theme file, which Import reads back (decision 368). */
async function downloadTheme(theme: ThemeView) {
  // Its fonts go in the file, so it works on another computer (decision 371).
  const fontData: Record<string, string> = {};
  for (const font of theme.fonts ?? []) {
    const data = await fileBase64("fonts", font.file);
    if (data) fontData[font.file] = data;
  }
  // And its images (decision 375).
  const imageData: Record<string, string> = {};
  for (const image of theme.images ?? []) {
    const data = await fileBase64("images", image.file);
    if (data) imageData[image.file] = data;
  }
  const file = exportTheme(theme, fontData, imageData);
  const url = URL.createObjectURL(new Blob([file], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${theme.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** This browser's language (M8); changing it reloads so every label is read again. */
function LanguageRow() {
  const choice = languageChoice();
  const browser = resolveLanguage("system", navigator.languages);
  return (
    <SettingRow id="language" title={t("language.label")} hint={t("language.hint")}>
      <NativeSelect
        size="sm"
        value={choice}
        aria-label={t("language.label")}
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
      </NativeSelect>
    </SettingRow>
  );
}

/** What the timeline shows on this device (decisions 212, 257). */
/**
 * Whether this device draws themes' shaders (decision 373), and why the shown one is not drawn
 * when it could not be.
 */
function EffectsSection() {
  const enabled = useThemeEffects((s) => s.enabled);
  const setEnabled = useThemeEffects((s) => s.setEnabled);
  const shader = useThemeEffects((s) => s.shader);
  const problem = useThemeEffects((s) => s.problem);
  useAction("theme.toggleEffects", () => setEnabled(!enabled));
  return (
    <SettingsSection title={t("themeEffects.section")}>
      <SettingRow id="theme-effects" title={t("themeEffects.label")} hint={t("themeEffects.hint")}>
        <Switch
          checked={enabled}
          aria-label={t("themeEffects.label")}
          onChange={(e) => setEnabled(e.target.checked)}
        />
      </SettingRow>
      {enabled && shader && problem && (
        <FieldError className="whitespace-pre-wrap font-mono text-[12px]">
          {t("themeEffects.problem", { problem })}
        </FieldError>
      )}
    </SettingsSection>
  );
}

function TimelineSection() {
  const runUsage = useDisplayPrefs((s) => s.runUsage);
  const setRunUsage = useDisplayPrefs((s) => s.setRunUsage);
  const debug = useDisplayPrefs((s) => s.debug);
  const setDebug = useDisplayPrefs((s) => s.setDebug);
  const toolCallsOpen = useDisplayPrefs((s) => s.toolCallsOpen);
  const setToolCallsOpen = useDisplayPrefs((s) => s.setToolCallsOpen);
  return (
    <SettingsSection title={t("display.timeline")}>
      <SettingRow
        id="tool-calls"
        title={t("display.toolCalls")}
        hint={t("display.toolCallsLine")}
        info={t("display.toolCallsHint")}
      >
        <Switch
          checked={toolCallsOpen}
          aria-label={t("display.toolCalls")}
          onChange={(e) => setToolCallsOpen(e.target.checked)}
        />
      </SettingRow>
      <SettingRow id="run-usage" title={t("display.runUsage")} hint={t("display.runUsageHint")}>
        <Switch
          checked={runUsage}
          aria-label={t("display.runUsage")}
          onChange={(e) => setRunUsage(e.target.checked)}
        />
      </SettingRow>
      <SettingRow
        id="debug"
        title={t("display.debug")}
        hint={t("display.debugLine")}
        info={t("display.debugHint")}
      >
        <Switch
          checked={debug}
          aria-label={t("display.debug")}
          onChange={(e) => setDebug(e.target.checked)}
        />
      </SettingRow>
      <StackedRow
        id="row-icons"
        title={t("display.rowIcons")}
        hint={t("display.rowIconsLine")}
        info={t("display.rowIconsHint")}
      >
        <RowIconsField />
      </StackedRow>
    </SettingsSection>
  );
}

/**
 * Settings › Appearance (10, themes; decision 298): the theme, what the timeline shows, and the
 * language, all for this browser; installing and uninstalling themes is for admins.
 */
export function AppearancePage() {
  const client = useClient();
  const admin = useCan("admin");
  const themes = useShell((s) => s.themes);
  const { selected, select } = useThemeState();
  const input = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<File[] | null>(null);
  const [editing, setEditing] = useState<{ from: ThemeView; edit: boolean } | null>(null);
  const viewOf = (id: string) => [...BUILTIN_VIEWS, ...themes].find((th) => th.id === id) ?? null;
  // A new theme starts from the one in use; "System" starts from Dark.
  const newTheme = () =>
    setEditing({
      from: viewOf(selected) ?? {
        id: "dark",
        name: t("theme.dark"),
        light: null,
        dark: DARK,
        customCss: "",
        source: "codeforge",
      },
      edit: false,
    });
  useAction("theme.new", newTheme, { enabled: admin });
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
    <SettingsFrame title={t("theme.title")}>
      <SettingsSection
        title={t("theme.section")}
        actions={
          <>
            <InfoTip text={t("theme.scope")} />
            {admin && (
              <Button type="button" size="sm" onClick={newTheme}>
                {t("theme.new")}
              </Button>
            )}
            {admin && (
              <Button type="button" size="sm" onClick={() => input.current?.click()}>
                {t("theme.import")}
              </Button>
            )}
            <input
              ref={input}
              type="file"
              accept=".json,.jsonc,application/json"
              multiple
              hidden
              onChange={onFiles}
            />
          </>
        }
      >
        {ids.map((id) => {
          const theme = themes.find((th) => th.id === id);
          const view = viewOf(id);
          return (
            <li
              key={id}
              id={id === selected ? "theme" : undefined}
              className={cn(SETTINGS_ROW, selected === id && "shadow-[inset_3px_0_var(--accent)]")}
            >
              <label className="inline-flex items-center gap-2.5">
                <input
                  type="radio"
                  name="theme"
                  checked={selected === id}
                  onChange={() => select(id)}
                />
                <Swatch tokens={themeTokens(id, themes)} preview={themePreview(id, themes)} large />
                <span className="min-w-0">
                  <span className="flex items-center font-medium">{themeLabel(id, themes)}</span>
                  {theme && (
                    <span className="text-[12px] text-muted-foreground mt-0.5 block">
                      {[theme.light && t("theme.light"), theme.dark && t("theme.dark")]
                        .filter(Boolean)
                        .join(" + ")}
                    </span>
                  )}
                </span>
              </label>
              <span className="flex flex-wrap justify-end gap-1.5">
                {theme && admin && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setEditing({ from: theme, edit: true })}
                  >
                    {t("theme.edit")}
                  </Button>
                )}
                {view && admin && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => setEditing({ from: view, edit: false })}
                  >
                    {t("theme.duplicate")}
                  </Button>
                )}
                {view && (
                  <Button type="button" size="sm" onClick={() => void downloadTheme(view)}>
                    {t("theme.export")}
                  </Button>
                )}
                {theme && admin && (
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void uninstall(theme)}
                  >
                    {t("theme.uninstall")}
                  </Button>
                )}
              </span>
            </li>
          );
        })}
      </SettingsSection>
      <EffectsSection />
      {admin && <ThemeSharingSection />}
      <TimelineSection />
      <SettingsSection title={t("language.label")}>
        <LanguageRow />
      </SettingsSection>
      {importing && <ImportDialog files={importing} onClose={() => setImporting(null)} />}
      {editing && (
        <ThemeEditor
          from={editing.from}
          edit={editing.edit}
          installed={themes}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsFrame>
  );
}
