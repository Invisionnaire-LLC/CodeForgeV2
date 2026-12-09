import type { ThemeTokens, ThemeView } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";
import { DARK, LIGHT } from "./builtin.ts";

// Apart from the Appearance page, which loads on demand, since the shell's theme picker uses
// these too.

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
