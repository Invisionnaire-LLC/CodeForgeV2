import type { ThemeTokens, ThemeView } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";
import { BUILTIN_VIEWS, LIGHT } from "./builtin.ts";
import type { ImportedTheme } from "./importer.ts";

// Apart from the Appearance page, which loads on demand, since the shell's theme picker uses
// these too.

/**
 * A theme's thumbnail: its preview picture when it carries one (decision 382), else a swatch of
 * its colors (10, themes).
 */
export function Swatch(props: {
  tokens: ThemeTokens | null | undefined;
  preview?: string | null | undefined;
  /** Draw a preview picture larger, where themes are chosen at leisure. */
  large?: boolean;
}) {
  const tk = props.tokens;
  if (props.preview) {
    return (
      <img
        src={props.preview}
        alt=""
        aria-hidden="true"
        className={`${props.large ? "h-[45px] w-[72px]" : "h-[30px] w-11"} flex-none rounded-[6px] border object-cover`}
        style={{ borderColor: tk?.["card-border"] }}
      />
    );
  }
  if (!tk) return null;
  return (
    <span
      className="inline-flex h-[30px] w-11 flex-none rounded-[6px] border p-1"
      aria-hidden="true"
      style={{ background: tk.bg, borderColor: tk["card-border"] }}
    >
      <span
        className="flex-1 rounded-[3px] flex flex-col justify-center gap-[3px] py-0 px-1"
        style={{ background: tk.card }}
      >
        <span className="h-[3px] w-[70%] rounded-[2px]" style={{ background: tk.text }} />
        <span className="h-[5px] w-[45%] rounded-[2px]" style={{ background: tk.accent }} />
      </span>
    </span>
  );
}

export function themeLabel(id: string, themes: readonly ThemeView[]): string {
  if (id === "system" || id === "light" || id === "dark" || id === "cyber") {
    return t(`theme.${id}`);
  }
  return themes.find((th) => th.id === id)?.name ?? id;
}

/** Where a theme's preview picture is served, when it names one of its images. */
export function themePreview(id: string, themes: readonly ThemeView[]): string | null {
  const theme = themes.find((th) => th.id === id);
  const image = theme?.images?.find((i) => i.name === theme.preview);
  return image ? `/api/theme-images/${image.file}` : null;
}

/** The preview of a theme being imported: a picture it carries, or one already kept. */
export function importedPreview(item: ImportedTheme): string | null {
  const name = item.theme.preview;
  if (!name) return null;
  const carried = item.carriedImages?.find((i) => i.name === name);
  if (carried) return `data:image/png;base64,${carried.data}`;
  const kept = item.theme.images?.find((i) => i.name === name);
  return kept ? `/api/theme-images/${kept.file}` : null;
}

export function themeTokens(id: string, themes: readonly ThemeView[]): ThemeTokens | null {
  if (id === "system") return LIGHT;
  const theme = [...BUILTIN_VIEWS, ...themes].find((th) => th.id === id);
  return theme ? (theme.dark ?? theme.light) : null;
}
