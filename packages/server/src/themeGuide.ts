import { THEME_EXTRA_TOKENS, THEME_TOKENS } from "@codeforge/contracts";

/**
 * How to write a theme, returned by `set_theme` when an agent passes `help` (decision 368). It is
 * not in the tool list, which agents pay for on every turn.
 */
export const THEME_GUIDE = `Pass set_theme a theme as one JSON object to install it; the user then applies it with one click. The same name replaces the theme saved before.

{
  "name": "Cyber Dusk",
  "dark": { "bg": "#05060b", "card": "#090c14", ... },   // light, dark or both
  "style": { "fontUi": "Inter, sans-serif", "fontCode": "JetBrains Mono, monospace", "radius": 4, "density": "compact", "canvas": "grid" },
  "customCss": "[data-cf=brand] { text-transform: uppercase }"
}

Colors are #rrggbb. Every mode needs all of these: ${THEME_TOKENS.join(", ")}. Text must read on card, bg, hover and active (4.5:1), and accent-text on accent.

Optional colors (left out, they are mixed from the ones above): ${THEME_EXTRA_TOKENS.join(", ")}.

style (all optional): fontUi and fontCode are font stacks; radius 0–24 px; density compact, normal or roomy; canvas plain, dots or grid (the board behind its tiles).

customCss is added after the app's own styles. Aim it at these attributes, which stay stable: [data-cf=topbar], [data-cf=brand], [data-cf=sidebar], [data-cf=main], [data-cf=tile], [data-cf=composer]. Use the color variables (var(--accent) and so on) so the theme's light and dark modes both work.`;
