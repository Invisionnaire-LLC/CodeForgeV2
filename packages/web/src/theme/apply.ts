import {
  BUILTIN_THEME_IDS,
  THEME_EXTRA_TOKENS,
  THEME_TOKENS,
  type ThemeEmitter,
  type ThemeFont,
  type ThemeImage,
  type ThemeShader,
  type ThemeStyle,
  type ThemeTokens,
  type ThemeView,
} from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { BUILTIN_VIEWS } from "./builtin.ts";
import { fontFaces, imageVars } from "./fonts.ts";

const KEY = "codeforge.theme";
export const BUILTIN_THEMES = BUILTIN_THEME_IDS;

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

const EFFECTS_KEY = "codeforge.themeEffects";

interface ThemeEffects {
  /** The shown theme's shader, or null (decision 373). */
  shader: ThemeShader | null;
  /** The shown theme's particle emitters, with the images they draw (decision 379). */
  particles: { emitters: readonly ThemeEmitter[]; images: Readonly<Record<string, string>> } | null;
  /** Why the shader is not drawn: it did not compile, or the GPU gave up. */
  problem: string | null;
  /** This device draws themes' shaders; off draws none (decision 373). */
  enabled: boolean;
  setShader(shader: ThemeShader | null): void;
  setParticles(particles: ThemeEffects["particles"]): void;
  setProblem(problem: string | null): void;
  setEnabled(enabled: boolean): void;
}

export const useThemeEffects = create<ThemeEffects>((set) => ({
  shader: null,
  particles: null,
  problem: null,
  enabled:
    (typeof localStorage === "undefined" ? null : localStorage.getItem(EFFECTS_KEY)) !== "off",
  setShader: (shader) => set({ shader, problem: null }),
  setParticles: (particles) => set({ particles }),
  setProblem: (problem) => set({ problem }),
  setEnabled(enabled) {
    localStorage.setItem(EFFECTS_KEY, enabled ? "on" : "off");
    set({ enabled });
  },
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

/** What a theme id shows as now; null tokens leave the stylesheet's defaults. */
export function resolveTheme(
  id: string,
  themes: readonly ThemeView[],
  prefersDark: boolean,
): {
  tokens: ThemeTokens | null;
  mode: "light" | "dark" | null;
  style: ThemeStyle;
  css: string;
  fonts: readonly ThemeFont[];
  images: readonly ThemeImage[];
  shader: ThemeShader | null;
  particles: readonly ThemeEmitter[];
  known: boolean;
} {
  // A built-in theme's id cannot be installed, so the built-in one always wins (decision 368).
  const theme = [...BUILTIN_VIEWS, ...themes].find((t) => t.id === id);
  if (!theme) {
    return {
      tokens: null,
      mode: null,
      style: {},
      css: "",
      fonts: [],
      images: [],
      shader: null,
      particles: [],
      known: id === "system",
    };
  }
  // A theme made for one mode switches the app to that mode (10).
  const mode =
    theme.light && theme.dark ? (prefersDark ? "dark" : "light") : theme.dark ? "dark" : "light";
  return {
    tokens: mode === "dark" ? theme.dark : theme.light,
    mode,
    style: theme.style ?? {},
    css: theme.customCss,
    fonts: theme.fonts ?? [],
    images: theme.images ?? [],
    shader: theme.shader ?? null,
    particles: theme.particles ?? [],
    known: true,
  };
}

/** Tailwind's spacing step (`--spacing`) for each density (decision 368). */
const DENSITY = { compact: "0.22rem", normal: "", roomy: "0.285rem" } as const;

/**
 * The CSS variables and root attributes a theme's style sets; an empty value takes the
 * stylesheet's own back.
 */
export function styleVars(style: ThemeStyle): Record<string, string> {
  return {
    "--font-ui": style.fontUi ?? "",
    "--font-code": style.fontCode ?? "",
    "--radius": style.radius === undefined ? "" : `${style.radius}px`,
    "--radius-small": style.radius === undefined ? "" : `${Math.max(0, style.radius - 4)}px`,
    "--spacing": DENSITY[style.density ?? "normal"],
  };
}

/**
 * Whether the page shows dark: Tailwind's `dark:` variant reads it as a class on the root
 * (index.css). A theme without a mode follows the system (decision 283).
 */
export function showsDark(mode: "light" | "dark" | null, prefersDark: boolean): boolean {
  return (mode ?? (prefersDark ? "dark" : "light")) === "dark";
}

/**
 * Applies the selected (or previewed) theme to the page: token and style variables on the root,
 * the color scheme, the canvas pattern, and the theme's custom CSS. An uninstalled theme falls
 * back to the default (10).
 */
export function useApplyTheme(themes: readonly ThemeView[], loaded: boolean) {
  const { selected, preview, drafts, select } = useThemeState();
  const prefersDark = usePrefersDark();
  const id = preview ?? selected;
  useEffect(() => {
    const { tokens, mode, style, css, fonts, images, shader, particles, known } = resolveTheme(
      id,
      [...themes, ...drafts],
      prefersDark,
    );
    if (!known && loaded && id === selected) {
      select("system");
      return;
    }
    const root = document.documentElement;
    for (const token of [...THEME_TOKENS, ...THEME_EXTRA_TOKENS]) {
      const value = tokens?.[token];
      if (value) root.style.setProperty(`--${token}`, value);
      else root.style.removeProperty(`--${token}`);
    }
    for (const [name, value] of Object.entries(styleVars(style))) {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    if (style.canvas && style.canvas !== "plain") root.dataset.cfCanvas = style.canvas;
    else delete root.dataset.cfCanvas;
    root.style.colorScheme = mode ?? "";
    root.classList.toggle("dark", showsDark(mode, prefersDark));
    // The theme's own fonts and images come first, so its CSS and font stacks can name them
    // (decisions 371, 375).
    const faces = [fontFaces(fonts), imageVars(images)].filter(Boolean).join("\n");
    let fontSheet = document.getElementById("codeforge-theme-fonts");
    if (faces) {
      if (!fontSheet) {
        fontSheet = document.createElement("style");
        fontSheet.id = "codeforge-theme-fonts";
        document.head.append(fontSheet);
      }
      if (fontSheet.textContent !== faces) fontSheet.textContent = faces;
    } else {
      fontSheet?.remove();
    }
    const effects = useThemeEffects.getState();
    if (JSON.stringify(effects.shader) !== JSON.stringify(shader)) effects.setShader(shader);
    const emitted =
      particles.length > 0
        ? {
            emitters: particles,
            images: Object.fromEntries(
              images.map((image) => [image.name, `/api/theme-images/${image.file}`]),
            ),
          }
        : null;
    if (JSON.stringify(effects.particles) !== JSON.stringify(emitted)) {
      effects.setParticles(emitted);
    }
    let sheet = document.getElementById("codeforge-theme-css");
    if (css) {
      if (!sheet) {
        sheet = document.createElement("style");
        sheet.id = "codeforge-theme-css";
        document.head.append(sheet);
      }
      sheet.textContent = css;
    } else {
      sheet?.remove();
    }
    // The terminal draws with its own colors: it re-reads them on this event.
    window.dispatchEvent(new Event("codeforge:theme"));
  }, [id, themes, drafts, prefersDark, loaded, selected, select]);
}
