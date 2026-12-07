import type { ThemeTokens } from "@codeforge/contracts";

/** The built-in light and dark palettes; they match the defaults in styles.css. */
export const LIGHT: Required<ThemeTokens> = {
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

export const DARK: Required<ThemeTokens> = {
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
