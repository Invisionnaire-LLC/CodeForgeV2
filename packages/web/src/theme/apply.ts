import { THEME_TOKENS, type ThemeTokens, type ThemeView } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { DARK, LIGHT } from "./builtin.ts";

const KEY = "codeforge.theme";
export const BUILTIN_THEMES = ["system", "light", "dark"] as const;

interface ThemeState {
  /** This client's theme: a built-in one or an installed theme's id (14, client settings). */
  selected: string;
  /** A theme shown while the user moves through a list; null shows the selected one. */
  preview: string | null;
  /** Themes read from files but not installed yet, so they can be previewed (S70). */
  drafts: readonly ThemeView[];
  select(id: string): void;
  setPreview(id: string | null): void;
  setDrafts(drafts: readonly ThemeView[]): void;
}

export const useThemeState = create<ThemeState>((set) => ({
  selected: (typeof localStorage === "undefined" ? null : localStorage.getItem(KEY)) ?? "system",
  preview: null,
  drafts: [],
  setDrafts: (drafts) => set({ drafts }),
  select(id) {
    localStorage.setItem(KEY, id);
    set({ selected: id, preview: null });
  },
  setPreview: (id) => set({ preview: id }),
}));

function usePrefersDark(): boolean {
  const query =
    typeof window === "undefined" ? null : window.matchMedia("(prefers-color-scheme: dark)");
  const [dark, setDark] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const change = () => setDark(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, [query]);
  return dark;
}

/** The tokens and mode a theme id shows as now; null tokens leave the stylesheet's defaults. */
export function resolveTheme(
  id: string,
  themes: readonly ThemeView[],
  prefersDark: boolean,
): { tokens: ThemeTokens | null; mode: "light" | "dark" | null; css: string; known: boolean } {
  if (id === "light") return { tokens: LIGHT, mode: "light", css: "", known: true };
  if (id === "dark") return { tokens: DARK, mode: "dark", css: "", known: true };
  const theme = themes.find((t) => t.id === id);
  if (!theme) return { tokens: null, mode: null, css: "", known: id === "system" };
  // A theme made for one mode switches the app to that mode (10).
  const mode =
    theme.light && theme.dark ? (prefersDark ? "dark" : "light") : theme.dark ? "dark" : "light";
  return {
    tokens: mode === "dark" ? theme.dark : theme.light,
    mode,
    css: theme.customCss,
    known: true,
  };
}

/**
 * Whether the page shows dark: Tailwind's `dark:` variant reads it as a class on the root
 * (index.css). A theme without a mode follows the system (decision 276).
 */
export function showsDark(mode: "light" | "dark" | null, prefersDark: boolean): boolean {
  return (mode ?? (prefersDark ? "dark" : "light")) === "dark";
}

/**
 * Applies the selected (or previewed) theme to the page: token variables on the root, the color
 * scheme, and the theme's custom CSS. An uninstalled theme falls back to the default (10).
 */
export function useApplyTheme(themes: readonly ThemeView[], loaded: boolean) {
  const { selected, preview, drafts, select } = useThemeState();
  const prefersDark = usePrefersDark();
  const id = preview ?? selected;
  useEffect(() => {
    const { tokens, mode, css, known } = resolveTheme(id, [...themes, ...drafts], prefersDark);
    if (!known && loaded && id === selected) {
      select("system");
      return;
    }
    const root = document.documentElement;
    for (const token of THEME_TOKENS) {
      const value = tokens?.[token];
      if (value) root.style.setProperty(`--${token}`, value);
      else root.style.removeProperty(`--${token}`);
    }
    root.style.colorScheme = mode ?? "";
    root.classList.toggle("dark", showsDark(mode, prefersDark));
    let style = document.getElementById("codeforge-theme-css");
    if (css) {
      if (!style) {
        style = document.createElement("style");
        style.id = "codeforge-theme-css";
        document.head.append(style);
      }
      style.textContent = css;
    } else {
      style?.remove();
    }
    // The terminal draws with its own colors: it re-reads them on this event.
    window.dispatchEvent(new Event("codeforge:theme"));
  }, [id, themes, drafts, prefersDark, loaded, selected, select]);
}
