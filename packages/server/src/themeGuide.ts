import { THEME_EXTRA_TOKENS, THEME_TOKENS } from "@codeforge/contracts";

/**
 * How to write a theme (decision 368): returned by `set_theme help`, which keeps it out of the
 * tool list agents pay for on every turn, and by the themes folder and its MCP server (369).
 */
export const THEME_FORMAT = `{
  "name": "Cyber Dusk",
  "dark": { "bg": "#05060b", "card": "#090c14", ... },   // light, dark or both
  "style": { "fontUi": "Orbitron, sans-serif", "fontCode": "JetBrains Mono, monospace", "radius": 4, "density": "compact", "canvas": "grid" },
  "fonts": [{ "family": "Orbitron", "weight": "400 900", "path": "/Users/me/fonts/Orbitron.woff2" }],
  "images": [{ "name": "frame", "path": "/Users/me/art/frame.png" }],
  "shader": { "code": "void mainImage(out vec4 color, in vec2 coord) { ... }", "opacity": 0.8, "speed": 1 },
  "customCss": "[data-cf=brand] { text-transform: uppercase }"
}

Colors are #rrggbb. Every mode needs all of these: ${THEME_TOKENS.join(", ")}. Text must read on card, bg, hover and active (4.5:1), and accent-text on accent.

Optional colors (left out, they are mixed from the ones above): ${THEME_EXTRA_TOKENS.join(", ")}.

style (all optional): fontUi and fontCode are font stacks; radius 0–24 px; density compact, normal or roomy; canvas plain, dots or grid (the board behind its tiles).

fonts (optional, up to 12): font files the theme carries, so it looks the same on every computer. Each has a family (the name to use in style.fontUi, style.fontCode or the CSS), an optional weight ("400", or "100 900" for a variable font) and style ("normal" or "italic"), and its bytes in one of: path (an absolute path to the file on this computer), data (base64), or file (a file beside the theme in the themes folder). WOFF2, WOFF, TTF or OTF, up to 2 MB each and 8 MB together. Fonts from the internet cannot load.

images (optional, up to 48): artwork the theme carries, for frames, crests, textures, tabs and icons, at full size: no need to shrink it into the CSS. Each has a name (lowercase letters, digits and hyphens) and its bytes as a font's are: path, data or file. PNG, JPEG, WebP, GIF or AVIF, up to 4 MB each and 16 MB together. The CSS uses one as var(--image-<name>), a url() ready for background or border-image: [data-cf=tile]::after { border-image: var(--image-frame) 48 / 24px stretch }.

shader (optional): a GLSL ES 3.00 fragment shader drawn live behind the sidebar and the board, written as Shadertoy's mainImage(out vec4 color, in vec2 coord). It gets iTime, iTimeDelta, iFrame, iResolution, iMouse, and the theme's colors as vec3 cfBg, cfCard, cfText and cfAccent (0 to 1). opacity 0–1 (default 1), speed 0–4 (0 holds it still), scale 0.25–1 (share of pixels drawn, default 0.5). It shows wherever tiles and the sidebar are see-through, so give them translucent backgrounds in customCss to let it through. It holds still when the system asks for less motion, and each device can turn shaders off.

customCss is added after the app's own styles. Animations (@keyframes) work here; wrap them in @media (prefers-reduced-motion: no-preference) so they stop for people who ask for less motion. Aim it at these attributes, which stay stable: [data-cf=topbar], [data-cf=brand], [data-cf=sidebar], [data-cf=search] (the sidebar's search), [data-cf=project] (a project's row in the sidebar), [data-cf=thread] (the open one has aria-current=page), [data-cf=thread-icon], [data-cf=main], [data-cf=tile], [data-cf=tile-head], [data-cf=tile-title], [data-cf=tab] (the open one has aria-selected=true), [data-cf=composer], [data-cf=composer-head], [data-cf=composer-bar], [data-cf=attach], [data-cf=send], [data-cf=user-message], [data-cf=meter] and [data-cf=meter-fill] (usage and context bars; the fill's width and color are inline, so override its color with !important), [data-cf=stage] (behind the sidebar and board), [data-cf=backdrop] (the shader's canvas); buttons are [data-slot=button], fields [data-slot=input], [data-slot=native-select] and [data-slot=textarea]. Use the color variables (var(--accent) and so on) so the theme's light and dark modes both work.

Matching a picture: when the user gives a mockup, it is the target, not a mood board. Go through it part by part (the top bar, the sidebar and its art, each panel's frame and corners, title bars, tabs open and closed, the open thread, fields, buttons, the message box and its send button, meters) and match each one's shape, size, thickness, color and ornament. Use the artwork they give through images rather than drawing a weaker copy in CSS; crop a piece out of a larger picture when that is what the mockup shows. Then compare the result with the mockup, and fix what still differs.`;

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
