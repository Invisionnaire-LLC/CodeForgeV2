import { THEME_EXTRA_TOKENS, THEME_TOKENS } from "@codeforge/contracts";

/**
 * How to write a theme (decision 368): returned by `set_theme help`, which keeps it out of the
 * tool list agents pay for on every turn, and by the themes folder and its MCP server (369).
 */
export const THEME_FORMAT = `{
  "name": "Cyber Dusk",
  "dark": { "bg": "#05060b", "card": "#090c14", ... },   // light, dark or both
  "style": { "fontUi": "Inter, sans-serif", "fontCode": "JetBrains Mono, monospace", "radius": 4, "density": "compact", "canvas": "grid" },
  "customCss": "[data-cf=brand] { text-transform: uppercase }"
}

Colors are #rrggbb. Every mode needs all of these: ${THEME_TOKENS.join(", ")}. Text must read on card, bg, hover and active (4.5:1), and accent-text on accent.

Optional colors (left out, they are mixed from the ones above): ${THEME_EXTRA_TOKENS.join(", ")}.

style (all optional): fontUi and fontCode are font stacks; radius 0–24 px; density compact, normal or roomy; canvas plain, dots or grid (the board behind its tiles).

customCss is added after the app's own styles. Aim it at these attributes, which stay stable: [data-cf=topbar], [data-cf=brand], [data-cf=sidebar], [data-cf=thread] (the open one has aria-current=page), [data-cf=main], [data-cf=tile], [data-cf=tile-head], [data-cf=tile-title], [data-cf=tab] (the open one has aria-selected=true), [data-cf=composer], [data-cf=composer-head], [data-cf=composer-bar], [data-cf=attach], [data-cf=send], [data-cf=user-message]. Use the color variables (var(--accent) and so on) so the theme's light and dark modes both work.`;

export const THEME_GUIDE = `Pass set_theme a theme as one JSON object to install it; the user then applies it with one click. The same name replaces the theme saved before.

${THEME_FORMAT}`;

/**
 * The README kept in the themes folder (decision 369), for people and for agents of other apps
 * that write a theme there.
 */
export const THEME_FOLDER_README = `# CodeForge themes

Put a theme here as a .json file and CodeForge installs it within a second, while it runs, or the
next time it starts. Pick it in Settings > Appearance; each browser and window chooses its own
theme. Saving the file again updates the theme. A theme with the same name as another replaces it.
Deleting the file leaves the theme installed: uninstall it in Settings > Appearance.

If a file cannot be read, CodeForge writes why beside it, in <file>.problem.txt, and removes that
note once the file is right.

The format:

${THEME_FORMAT}
`;
