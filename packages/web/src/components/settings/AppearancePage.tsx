import type { ThemeView } from "@codeforge/contracts";
import { type ChangeEvent, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import {
  FieldActions,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldToggle,
} from "~/components/ui/field.tsx";
import { NativeSelect } from "~/components/ui/input.tsx";
import { Item, ItemGroup, ItemTitle } from "~/components/ui/item.tsx";
import { PageHeader, PageTitle } from "~/components/ui/page-header.tsx";
import { cn } from "~/lib/utils.ts";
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
import { type ImportedTheme, importThemeFile, pairThemes } from "../../theme/importer.ts";
import { Swatch, themeLabel, themeTokens } from "../../theme/swatch.tsx";
import { useDisplayPrefs } from "../useDisplayPrefs.ts";
import { RowIconsField } from "./RowIconsField.tsx";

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
    <Dialog onClose={close} size="wide">
      <DialogTitle>{t("theme.importTitle")}</DialogTitle>
      {!results && <p className="text-muted-foreground text-[12px]">{t("theme.reading")}</p>}
      {results && (
        <ItemGroup>
          {results.ok.map((item) => (
            <Item key={item.theme.id}>
              <span className="inline-flex items-center gap-2.5">
                <Swatch tokens={item.theme.dark ?? item.theme.light} />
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
              <span className="flex flex-wrap [align-content:flex-start] justify-end gap-1.5 max-w-[45%]">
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

/** Settings › Appearance: pick a theme for this client, import, uninstall (10, themes). */
/** This browser's language (M8); changing it reloads so every label is read again. */
function LanguagePicker() {
  const choice = languageChoice();
  const browser = resolveLanguage("system", navigator.languages);
  return (
    <FieldLabel className="mb-4 flex flex-col items-start gap-1">
      {t("language.label")}
      <NativeSelect
        size="sm"
        className="max-w-80"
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
      </NativeSelect>
      <FieldDescription as="span">{t("language.hint")}</FieldDescription>
    </FieldLabel>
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
    <ItemGroup aria-label={t("display.timeline")}>
      <Item>
        <FieldToggle>
          <input
            type="checkbox"
            checked={toolCallsOpen}
            onChange={(e) => setToolCallsOpen(e.target.checked)}
          />
          <span>
            <ItemTitle as="span">{t("display.toolCalls")}</ItemTitle>
            <span className="text-[12px] text-muted-foreground block mt-0.5">
              {t("display.toolCallsHint")}
            </span>
          </span>
        </FieldToggle>
      </Item>
      <Item>
        <FieldToggle>
          <input
            type="checkbox"
            checked={runUsage}
            onChange={(e) => setRunUsage(e.target.checked)}
          />
          <span>
            <ItemTitle as="span">{t("display.runUsage")}</ItemTitle>
            <span className="text-[12px] text-muted-foreground block mt-0.5">
              {t("display.runUsageHint")}
            </span>
          </span>
        </FieldToggle>
      </Item>
      <Item>
        <RowIconsField />
      </Item>
      <Item>
        <FieldToggle>
          <input type="checkbox" checked={debug} onChange={(e) => setDebug(e.target.checked)} />
          <span>
            <ItemTitle as="span">{t("display.debug")}</ItemTitle>
            <span className="text-[12px] text-muted-foreground block mt-0.5">
              {t("display.debugHint")}
            </span>
          </span>
        </FieldToggle>
      </Item>
    </ItemGroup>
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
    <div className="flex flex-col w-full min-h-0">
      <PageHeader>
        <PageTitle>{t("theme.title")}</PageTitle>
        <span className="flex-1" />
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
      </PageHeader>
      <div className="overflow-auto py-4 px-5 max-w-225">
        <LanguagePicker />
        <TimelineOptions />
        <p className="text-[12px] text-muted-foreground">{t("theme.scope")}</p>
        <ItemGroup aria-label={t("theme.title")}>
          {ids.map((id) => {
            const theme = themes.find((th) => th.id === id);
            return (
              <Item key={id} className={cn(selected === id && "border-primary")}>
                <label className="inline-flex items-center gap-2.5">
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
                      <span className="text-[12px] text-muted-foreground">
                        {" "}
                        {[theme.light && t("theme.light"), theme.dark && t("theme.dark")]
                          .filter(Boolean)
                          .join(" + ")}
                      </span>
                    )}
                  </span>
                </label>
                {theme && admin && (
                  <span className="flex flex-wrap [align-content:flex-start] justify-end gap-1.5 max-w-[45%]">
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() => void uninstall(theme)}
                    >
                      {t("theme.uninstall")}
                    </Button>
                  </span>
                )}
              </Item>
            );
          })}
        </ItemGroup>
      </div>
      {importing && <ImportDialog files={importing} onClose={() => setImporting(null)} />}
    </div>
  );
}
