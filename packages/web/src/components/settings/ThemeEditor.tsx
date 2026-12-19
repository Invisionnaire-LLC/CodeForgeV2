import {
  THEME_EXTRA_TOKENS,
  THEME_FONTS_MAX,
  THEME_IMAGES_MAX,
  THEME_TOKENS,
  type ThemeFont,
  type ThemeImage,
  type ThemeShader,
  type ThemeStyle,
  type ThemeToken,
  type ThemeTokens,
  ThemeView,
} from "@codeforge/contracts";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { Input, NativeSelect, Textarea } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient } from "../../client.tsx";
import type { MessageKey } from "../../i18n/en.ts";
import { t } from "../../i18n/t.ts";
import { useThemeEffects, useThemeState } from "../../theme/apply.ts";
import { DARK, LIGHT } from "../../theme/builtin.ts";
import { keepFont, keepImage } from "../../theme/fontFiles.ts";
import { themeIdFor } from "../../theme/ids.ts";
import { SHADER_EXAMPLE } from "../../theme/shaderExample.ts";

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

/** A family name a font file suggests: its name without the extension or odd characters. */
function familyOf(fileName: string): string {
  const base = fileName
    .replace(/\.[^.]+$/, "")
    .replace(/[-_](regular|bold|italic|light|medium|semibold|black|thin|variable|vf)\b.*$/i, "")
    .replace(/[^\w -]+/g, " ")
    .trim();
  return /^[A-Za-z0-9]/.test(base) ? base.slice(0, 60) : `Font ${base}`.slice(0, 60);
}

/** The fonts a theme carries (decision 371): add a file, name its family, weight and style. */
function FontsField(props: { fonts: ThemeFont[]; onChange(fonts: ThemeFont[]): void }) {
  const { fonts } = props;
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const set = (index: number, change: Partial<ThemeFont>) =>
    props.onChange(fonts.map((f, i) => (i === index ? { ...f, ...change } : f)));
  const add = async (files: FileList | null) => {
    if (!files) return;
    setBusy(true);
    setProblem(false);
    const added: ThemeFont[] = [];
    for (const file of [...files].slice(0, THEME_FONTS_MAX - fonts.length)) {
      const kept = await keepFont(file).catch(() => null);
      if (kept) added.push({ family: familyOf(file.name), file: kept });
      else setProblem(true);
    }
    setBusy(false);
    if (added.length > 0) props.onChange([...fonts, ...added]);
  };
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[12px] font-semibold text-muted-foreground">
          {t("theme.fonts")}
        </h3>
        <Button
          type="button"
          size="sm"
          disabled={busy || fonts.length >= THEME_FONTS_MAX}
          onClick={() => picker.current?.click()}
        >
          {t("theme.addFont")}
        </Button>
        <input
          ref={picker}
          type="file"
          accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
          multiple
          hidden
          onChange={(e) => {
            void add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <span className="text-[12px] text-muted-foreground">{t("theme.fontsHint")}</span>
      {fonts.map((font, index) => (
        <div key={font.file + String(index)} className="flex items-center gap-2">
          <Input
            size="sm"
            className="min-w-0 flex-1"
            aria-label={t("theme.fontFamily")}
            value={font.family}
            maxLength={60}
            onChange={(e) => set(index, { family: e.target.value })}
          />
          <Input
            size="sm"
            className="w-24 flex-none"
            aria-label={t("theme.fontWeight")}
            placeholder="400"
            value={font.weight ?? ""}
            onChange={(e) =>
              set(index, e.target.value ? { weight: e.target.value } : { weight: undefined })
            }
          />
          <NativeSelect
            size="sm"
            className="w-28 flex-none"
            aria-label={t("theme.fontStyle")}
            value={font.style ?? "normal"}
            onChange={(e) =>
              set(index, {
                style: e.target.value === "italic" ? "italic" : undefined,
              })
            }
          >
            <option value="normal">{t("theme.fontStyle.normal")}</option>
            <option value="italic">{t("theme.fontStyle.italic")}</option>
          </NativeSelect>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            title={t("theme.removeFont")}
            aria-label={t("theme.removeFont")}
            onClick={() => props.onChange(fonts.filter((_, i) => i !== index))}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      {problem && <FieldError>{t("theme.fontFailed")}</FieldError>}
    </section>
  );
}

/** A name for an image from its file name: lowercase letters, digits and hyphens, not taken. */
function imageNameOf(fileName: string, taken: readonly string[]): string {
  const base =
    fileName
      .replace(/\.[^.]+$/, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^[^a-z]+|-+$/g, "")
      .slice(0, 32) || "image";
  let name = base;
  for (let n = 2; taken.includes(name); n += 1) name = `${base}-${n}`;
  return name;
}

/**
 * The images a theme carries (decision 375): add a file and name it; the CSS uses it as
 * `var(--image-<name>)`.
 */
function ImagesField(props: { images: ThemeImage[]; onChange(images: ThemeImage[]): void }) {
  const { images } = props;
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const add = async (files: FileList | null) => {
    if (!files) return;
    setBusy(true);
    setProblem(false);
    const next = [...images];
    for (const file of [...files].slice(0, THEME_IMAGES_MAX - images.length)) {
      const kept = await keepImage(file).catch(() => null);
      if (kept) {
        next.push({
          name: imageNameOf(
            file.name,
            next.map((i) => i.name),
          ),
          file: kept,
        });
      } else setProblem(true);
    }
    setBusy(false);
    if (next.length > images.length) props.onChange(next);
  };
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <h3 className="m-0 flex-1 text-[12px] font-semibold text-muted-foreground">
          {t("theme.images")}
        </h3>
        <Button
          type="button"
          size="sm"
          disabled={busy || images.length >= THEME_IMAGES_MAX}
          onClick={() => picker.current?.click()}
        >
          {t("theme.addImage")}
        </Button>
        <input
          ref={picker}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          multiple
          hidden
          onChange={(e) => {
            void add(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      <span className="text-[12px] text-muted-foreground">{t("theme.imagesHint")}</span>
      {images.map((image, index) => (
        <div key={image.file + String(index)} className="flex items-center gap-2">
          <img
            src={`/api/theme-images/${image.file}`}
            alt=""
            className="size-8 flex-none rounded-sm object-contain bg-secondary"
          />
          <Input
            size="sm"
            className="min-w-0 flex-1 font-mono"
            aria-label={t("theme.imageName")}
            value={image.name}
            maxLength={40}
            onChange={(e) =>
              props.onChange(
                images.map((item, i) =>
                  i === index
                    ? { ...item, name: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "") }
                    : item,
                ),
              )
            }
          />
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground"
            title={t("theme.removeImage")}
            aria-label={t("theme.removeImage")}
            onClick={() => props.onChange(images.filter((_, i) => i !== index))}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ))}
      {problem && <FieldError>{t("theme.imageFailed")}</FieldError>}
    </section>
  );
}

/** A theme's shader (decision 373): its code, how strongly it shows and how fast it runs. */
function ShaderField(props: {
  shader: ThemeShader | null;
  onChange(shader: ThemeShader | null): void;
}) {
  const codeId = useId();
  const enabled = useThemeEffects((s) => s.enabled);
  const problem = useThemeEffects((s) => s.problem);
  const shader = props.shader;
  const setCode = (code: string) =>
    props.onChange(code.trim() ? { ...(shader ?? {}), code } : null);
  const setNumber = (key: "opacity" | "speed", value: string, max: number) => {
    if (!shader) return;
    const next = { ...shader };
    if (value === "") delete next[key];
    else next[key] = Math.max(0, Math.min(max, Number(value)));
    props.onChange(next);
  };
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <label htmlFor={codeId} className="flex-1 text-[12px] font-semibold text-muted-foreground">
          {t("theme.shader")}
        </label>
        {!shader && (
          <Button type="button" size="sm" onClick={() => setCode(SHADER_EXAMPLE)}>
            {t("theme.shaderExample")}
          </Button>
        )}
      </div>
      <span className="text-[12px] text-muted-foreground">{t("theme.shaderHint")}</span>
      <Textarea
        id={codeId}
        size="sm"
        rows={8}
        spellCheck={false}
        className="font-mono text-[12px]"
        value={shader?.code ?? ""}
        onChange={(e) => setCode(e.target.value)}
      />
      {shader && (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t("theme.shaderOpacity")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                type="number"
                min={0}
                max={1}
                step={0.05}
                value={shader.opacity ?? ""}
                placeholder="1"
                onChange={(e) => setNumber("opacity", e.target.value, 1)}
              />
            )}
          </Field>
          <Field label={t("theme.shaderSpeed")}>
            {(id) => (
              <Input
                id={id}
                size="sm"
                type="number"
                min={0}
                max={4}
                step={0.1}
                value={shader.speed ?? ""}
                placeholder="1"
                onChange={(e) => setNumber("speed", e.target.value, 4)}
              />
            )}
          </Field>
        </div>
      )}
      {shader && !enabled && (
        <span className="text-[12px] text-muted-foreground">{t("theme.shaderOff")}</span>
      )}
      {shader && enabled && problem && (
        <FieldError className="whitespace-pre-wrap font-mono text-[12px]">
          {t("themeEffects.problem", { problem })}
        </FieldError>
      )}
    </section>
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
  const [fonts, setFonts] = useState<ThemeFont[]>(from.fonts ?? []);
  const [images, setImages] = useState<ThemeImage[]>(from.images ?? []);
  const [shader, setShader] = useState<ThemeShader | null>(from.shader ?? null);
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
    ...(fonts.length > 0 ? { fonts } : {}),
    ...(shader ? { shader } : {}),
    // Particles have no fields here yet; an edit keeps the theme's own (decision 379).
    ...(from.particles ? { particles: from.particles } : {}),
    // Its preview stays while the image it names does (decision 382).
    ...(from.preview && images.some((image) => image.name === from.preview)
      ? { preview: from.preview }
      : {}),
    ...(images.length > 0 ? { images } : {}),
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
        <FontsField fonts={fonts} onChange={setFonts} />
        <ImagesField images={images} onChange={setImages} />
        <ShaderField shader={shader} onChange={setShader} />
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
