import type { THEME_TOKENS, ThemeView } from "@codeforge/contracts";

/** Every base token with its color: what a built-in palette and a fallback give. */
export type BaseTokens = Record<(typeof THEME_TOKENS)[number], string>;

/** The built-in light and dark palettes; they match the defaults in styles.css. */
export const LIGHT: BaseTokens = {
  bg: "#f4f4f5",
  card: "#ffffff",
  "card-border": "#e4e4e7",
  text: "#18181b",
  "text-muted": "#62626b",
  hover: "#efeff1",
  active: "#e4e4e8",
  accent: "#2f62d6",
  "accent-text": "#ffffff",
  "user-bubble": "#ececef",
  danger: "#c4372f",
  "danger-soft": "#fbeae9",
  warning: "#b97a0a",
  success: "#2f9c5a",
  idle: "#8e8e96",
  focus: "#2f62d6",
};

export const DARK: BaseTokens = {
  bg: "#0b0b0c",
  card: "#101012",
  "card-border": "#232327",
  text: "#ededef",
  "text-muted": "#8e8e97",
  hover: "#19191c",
  active: "#222226",
  accent: "#7aa2f7",
  "accent-text": "#0b0b0c",
  "user-bubble": "#1d1d21",
  danger: "#f07167",
  "danger-soft": "#2e1716",
  warning: "#e6b450",
  success: "#5cc488",
  idle: "#6a6a73",
  focus: "#7aa2f7",
};

/**
 * Cyber (decision 368): near-black surfaces with cyan, magenta and green neon, sharp corners, a
 * grid on the board and glowing edges. Its CSS reaches the app through the `data-cf` hooks only.
 */
export const CYBER: ThemeView = {
  id: "cyber",
  name: "Cyber",
  light: null,
  dark: {
    bg: "#05060b",
    card: "#090c14",
    "card-border": "#1a2b40",
    text: "#d6f7ff",
    "text-muted": "#7d9ab3",
    hover: "#0f1724",
    active: "#16233a",
    accent: "#00e5ff",
    "accent-text": "#00141a",
    "user-bubble": "#111a2c",
    danger: "#ff3d6e",
    "danger-soft": "#2b0c17",
    warning: "#ffd319",
    success: "#2bff88",
    idle: "#5c7189",
    focus: "#ff2bd6",
    sidebar: "#070a11",
    topbar: "#04050a",
    composer: "#0c1220",
    canvas: "#020308",
    selection: "#5a1450",
    "code-bg": "#04060c",
    "syntax-comment": "#6f8aa6",
    "syntax-keyword": "#ff2bd6",
    "syntax-string": "#2bff88",
    "syntax-number": "#ffd319",
    "syntax-function": "#00e5ff",
    "syntax-type": "#b98cff",
    "syntax-variable": "#d6f7ff",
    "diff-add": "#2bff88",
    "diff-del": "#ff3d6e",
    info: "#00e5ff",
    "term-black": "#090c14",
    "term-red": "#ff3d6e",
    "term-green": "#2bff88",
    "term-yellow": "#ffd319",
    "term-blue": "#3d8bff",
    "term-magenta": "#ff2bd6",
    "term-cyan": "#00e5ff",
    "term-white": "#d6f7ff",
    "term-bright-black": "#4a5d75",
    "term-bright-red": "#ff7096",
    "term-bright-green": "#7dffb5",
    "term-bright-yellow": "#ffe36e",
    "term-bright-blue": "#7ab0ff",
    "term-bright-magenta": "#ff7ae6",
    "term-bright-cyan": "#7ff3ff",
    "term-bright-white": "#ffffff",
  },
  style: {
    fontUi: '"Rajdhani", "Space Grotesk", "Inter", ui-sans-serif, system-ui, sans-serif',
    fontCode: '"JetBrains Mono", "Fira Code", ui-monospace, "SF Mono", Menlo, monospace',
    radius: 4,
    canvas: "grid",
  },
  customCss: `/* Cyber: neon edges, a faint scanline sheen and an uppercase brand. */
* {
  scrollbar-color: color-mix(in srgb, var(--accent) 35%, transparent) transparent;
}
body::after {
  content: "";
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 2147483647;
  background: repeating-linear-gradient(to bottom, rgb(255 255 255 / 0.018) 0 1px, transparent 1px 3px);
}
[data-cf="brand"] {
  color: var(--accent);
  letter-spacing: 0.14em;
  text-transform: uppercase;
  text-shadow: 0 0 10px color-mix(in srgb, var(--accent) 65%, transparent);
}
[data-cf="topbar"] {
  box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--accent) 45%, transparent);
}
[data-cf="sidebar"] {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--accent) 28%, transparent),
    0 0 24px -8px color-mix(in srgb, var(--accent) 45%, transparent);
}
[data-cf="tile"]:focus-within {
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--accent) 70%, transparent),
    0 0 22px -6px color-mix(in srgb, var(--accent) 55%, transparent);
}
[data-cf="composer"]:focus-within {
  border-color: var(--accent);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--accent) 35%, transparent),
    0 0 28px -8px color-mix(in srgb, var(--focus) 60%, transparent);
}
:focus-visible {
  box-shadow: 0 0 12px color-mix(in srgb, var(--focus) 55%, transparent);
}
`,
  source: "codeforge",
};

/** The built-in themes that are themes of their own; "system" follows the stylesheet. */
export const BUILTIN_VIEWS: readonly ThemeView[] = [
  { id: "light", name: "Light", light: LIGHT, dark: null, customCss: "", source: "codeforge" },
  { id: "dark", name: "Dark", light: null, dark: DARK, customCss: "", source: "codeforge" },
  CYBER,
];
