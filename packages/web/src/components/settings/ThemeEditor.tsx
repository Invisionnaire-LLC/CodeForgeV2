import {
  THEME_EXTRA_TOKENS,
  THEME_TOKENS,
  type ThemeStyle,
  type ThemeToken,
  type ThemeTokens,
  ThemeView,
} from "@codeforge/contracts";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient } from "../../client.tsx";
import type { MessageKey } from "../../i18n/en.ts";
import { t } from "../../i18n/t.ts";
import { useThemeState } from "../../theme/apply.ts";
import { DARK, LIGHT } from "../../theme/builtin.ts";
import { themeIdFor } from "../../theme/ids.ts";

type Mode = "light" | "dark";

/** The editor's groups of colors (decision 368): base tokens first, then the extra ones. */
const GROUPS: [MessageKey, readonly ThemeToken[]][] = [
  ["theme.group.base", THEME_TOKENS],
  ["theme.group.surfaces", ["sidebar", "topbar", "composer", "canvas", "selection", "info"]],
  [
    "theme.group.code",
    THEME_EXTRA_TOKENS.filter((x) => x === "code-bg" || /^(syntax|diff)-/.test(x)),
  ],
  ["theme.group.terminal", THEME_EXTRA_TOKENS.filter((x) => x.startsWith("term-"))],
];

const BASE: ReadonlySet<string> = new Set(THEME_TOKENS);
const PREVIEW_ID = "preview:editor";

/** A color as the page shows it now, for a field that has no color of its own. */
function shown(token: ThemeToken): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
}

function ColorField(props: {
  token: ThemeToken;
  value: string | undefined;
  onChange(value: string | undefined): void;
}) {
  const { token, value } = props;
  return (
    <label className="flex items-center gap-2 py-0.5 text-[12px]">
      <input
        type="color"
        className="h-6 w-8 flex-none cursor-pointer"
        value={value ?? shown(token)}
        onChange={(e) => props.onChange(e.target.value)}
      />
      <span className="min-w-0 flex-1 truncate font-mono">{token}</span>
      {value === undefined ? (
        <span className="text-muted-foreground">{t("theme.auto")}</span>
      ) : (
        !BASE.has(token) && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            title={t("theme.clear")}
            aria-label={t("theme.clear")}
            onClick={() => props.onChange(undefined)}
          >
            <X size={12} aria-hidden="true" />
          </button>
        )
      )}
    </label>
  );
}

/** A labelled control on one line. */
function Field(props: { label: string; children(id: string): ReactNode }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor={id} className="w-28 flex-none">
        {props.label}
      </label>
      {props.children(id)}
    </div>
  );
}

/**
 * Makes, duplicates or edits a theme (decision 368): its colors for each mode, its style and its
 * CSS. Every change shows on the page at once; nothing is kept until Save installs it.
 */
export function ThemeEditor(props: {
  /** The theme to start from. */
  from: ThemeView;
  /** True to save over it (an installed theme); false to save a new one. */
  edit: boolean;
  installed: readonly ThemeView[];
  onClose(): void;
}) {
  const client = useClient();
  const setPreview = useThemeState((s) => s.setPreview);
  const setDrafts = useThemeState((s) => s.setDrafts);
  const { from } = props;
  const [name, setName] = useState(
    props.edit ? from.name : t("theme.copyName", { name: from.name }),
  );
  const [modes, setModes] = useState<Record<Mode, ThemeTokens | null>>({
    light: from.light,
    dark: from.dark,
  });
  const [mode, setMode] = useState<Mode>(from.dark ? "dark" : "light");
  const [style, setStyle] = useState<ThemeStyle>(from.style ?? {});
  const [css, setCss] = useState(from.customCss);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const cssId = useId();

  const id = themeIdFor(
    name,
    props.edit ? from.id : null,
    props.installed.map((th) => th.id),
  );
  const draft: ThemeView = {
    id,
    name: name.trim() || from.name,
    light: modes.light,
    dark: modes.dark,
    ...(Object.keys(style).length > 0 ? { style } : {}),
    customCss: css,
    source: "codeforge",
  };

  // The page shows the theme as it is edited.
  const serialized = JSON.stringify(draft);
  useEffect(() => {
    setDrafts([{ ...(JSON.parse(serialized) as ThemeView), id: PREVIEW_ID }]);
    setPreview(PREVIEW_ID);
  }, [serialized, setDrafts, setPreview]);

  const close = () => {
    setPreview(null);
    setDrafts([]);
    props.onClose();
  };

  const tokens = modes[mode];
  const setToken = (token: ThemeToken, value: string | undefined) => {
    if (!tokens) return;
    const next: Record<string, string> = { ...tokens };
    if (value === undefined) delete next[token];
    else next[token] = value;
    setModes({ ...modes, [mode]: next as ThemeTokens });
  };
  const toggleMode = (which: Mode, on: boolean) => {
    const other = which === "light" ? "dark" : "light";
    // A theme keeps at least one mode.
    if (!on && !modes[other]) return;
    setModes({ ...modes, [which]: on ? { ...(which === "light" ? LIGHT : DARK) } : null });
    setMode(on ? which : other);
  };
  const setStyleField = <K extends keyof ThemeStyle>(key: K, value: ThemeStyle[K] | undefined) => {
    const next = { ...style };
    if (value === undefined || value === "") delete next[key];
    else next[key] = value;
    setStyle(next);
  };

  const save = async () => {
    const parsed = ThemeView.safeParse(draft);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError(`${issue?.path.join(".") ?? ""} ${issue?.message ?? ""}`.trim());
      return;
    }
    setBusy(true);
    const result = await client.command("theme.install", { theme: parsed.data });
    setBusy(false);
    if (result.status === "rejected") {
      setError(result.error.message);
      return;
    }
    useThemeState.getState().select(parsed.data.id);
    setDrafts([]);
    props.onClose();
  };

  return (
    <Dialog onClose={close} size="wide">
      <DialogTitle>{t(props.edit ? "theme.editTitle" : "theme.newTitle")}</DialogTitle>
      <div className="flex flex-col gap-3 text-[13px]">
        <Field label={t("theme.name")}>
          {(id) => (
            <Input
              id={id}
              size="sm"
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <div className="flex items-center gap-4">
          <span className="w-28 flex-none">{t("theme.modes")}</span>
          {(["light", "dark"] as const).map((which) => (
            <span key={which} className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={modes[which] !== null}
                aria-label={t(`theme.${which}`)}
                onChange={(e) => toggleMode(which, e.target.checked)}
              />
              <button
                type="button"
                className={cn(
                  "rounded-sm px-2 py-0.5",
                  mode === which ? "bg-secondary font-medium" : "text-muted-foreground",
                )}
                disabled={modes[which] === null}
                onClick={() => setMode(which)}
              >
                {t(`theme.${which}`)}
              </button>
            </span>
          ))}
        </div>
        {tokens && (
          <div className="grid max-h-[38vh] grid-cols-1 gap-x-6 gap-y-3 overflow-y-auto pr-1 sm:grid-cols-2">
            {GROUPS.map(([title, group]) => (
              <section key={title}>
                <h3 className="m-0 mb-1 text-[12px] font-semibold text-muted-foreground">
                  {t(title)}
                </h3>
                {group.map((token) => (
                  <ColorField
                    key={`${mode}-${token}`}
                    token={token}
                    value={tokens[token]}
                    onChange={(value) => setToken(token, value)}
                  />
                ))}
              </section>
            ))}
          </div>
        )}
        <h3 className="m-0 text-[12px] font-semibold text-muted-foreground">{t("theme.style")}</h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t("theme.fontUi")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                value={style.fontUi ?? ""}
                placeholder={t("theme.default")}
                onChange={(e) => setStyleField("fontUi", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("theme.fontCode")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                value={style.fontCode ?? ""}
                placeholder={t("theme.default")}
                onChange={(e) => setStyleField("fontCode", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("theme.radius")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                type="number"
                min={0}
                max={24}
                value={style.radius ?? ""}
                placeholder={t("theme.default")}
                onChange={(e) =>
                  setStyleField(
                    "radius",
                    e.target.value === ""
                      ? undefined
                      : Math.max(0, Math.min(24, Math.round(Number(e.target.value)))),
                  )
                }
              />
            )}
          </Field>
          <Field label={t("theme.density")}>
            {(id) => (
              <NativeSelect
                id={id}
                size="sm"
                value={style.density ?? "normal"}
                onChange={(e) =>
                  setStyleField(
                    "density",
                    e.target.value === "normal"
                      ? undefined
                      : (e.target.value as ThemeStyle["density"]),
                  )
                }
              >
                {(["compact", "normal", "roomy"] as const).map((d) => (
                  <option key={d} value={d}>
                    {t(`theme.density.${d}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field label={t("theme.canvas")}>
            {(id) => (
              <NativeSelect
                id={id}
                size="sm"
                value={style.canvas ?? "plain"}
                onChange={(e) =>
                  setStyleField(
                    "canvas",
                    e.target.value === "plain"
                      ? undefined
                      : (e.target.value as ThemeStyle["canvas"]),
                  )
                }
              >
                {(["plain", "dots", "grid"] as const).map((c) => (
                  <option key={c} value={c}>
                    {t(`theme.canvas.${c}`)}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={cssId} className="text-[12px] font-semibold text-muted-foreground">
            {t("theme.css")}
          </label>
          <span className="text-[12px] text-muted-foreground">{t("theme.cssHint")}</span>
          <Textarea
            id={cssId}
            size="sm"
            rows={7}
            spellCheck={false}
            className="font-mono text-[12px]"
            value={css}
            onChange={(e) => setCss(e.target.value)}
          />
        </div>
      </div>
      {error && <FieldError>{error}</FieldError>}
      <FieldActions>
        <Button type="button" variant="quiet" onClick={close}>
          {t("rollback.cancel")}
        </Button>
        <Button type="button" variant="primary" disabled={busy} onClick={() => void save()}>
          {t("theme.save")}
        </Button>
      </FieldActions>
    </Dialog>
  );
}
