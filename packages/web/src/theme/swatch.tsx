import type { ThemeTokens, ThemeView } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";
import { BUILTIN_VIEWS, LIGHT } from "./builtin.ts";

// Apart from the Appearance page, which loads on demand, since the shell's theme picker uses
// these too.

/** A theme's thumbnail: a swatch of its colors (10, themes). */
export function Swatch(props: { tokens: ThemeTokens | null | undefined }) {
  const tk = props.tokens;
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

export function themeTokens(id: string, themes: readonly ThemeView[]): ThemeTokens | null {
  if (id === "system") return LIGHT;
  const theme = [...BUILTIN_VIEWS, ...themes].find((th) => th.id === id);
  return theme ? (theme.dark ?? theme.light) : null;
}
