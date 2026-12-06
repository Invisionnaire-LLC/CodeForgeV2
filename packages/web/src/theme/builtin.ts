import type { ThemeTokens } from "@codeforge/contracts";

/** The built-in light and dark palettes; they match the defaults in styles.css. */
export const LIGHT: Required<ThemeTokens> = {
  bg: "#eef0f3",
  card: "#ffffff",
  "card-border": "#dfe3e8",
  text: "#1c2129",
  "text-muted": "#636d81",
  hover: "#f2f4f7",
  active: "#e6ecfa",
  accent: "#3b6fd9",
  "accent-text": "#ffffff",
  "user-bubble": "#e8eefb",
  danger: "#c4372f",
  "danger-soft": "#fbeae9",
  warning: "#c58712",
  success: "#2f9c5a",
  idle: "#8c94a2",
  focus: "#3b6fd9",
};

export const DARK: Required<ThemeTokens> = {
  bg: "#0f1115",
  card: "#171a20",
  "card-border": "#262b34",
  text: "#e6e8ec",
  "text-muted": "#8b93a3",
  hover: "#1f232b",
  active: "#222c40",
  accent: "#6b95ec",
  "accent-text": "#0f1115",
  "user-bubble": "#1f2a40",
  danger: "#f07167",
  "danger-soft": "#3a1f1e",
  warning: "#e6b450",
  success: "#5cc488",
  idle: "#5f6774",
  focus: "#6b95ec",
};
