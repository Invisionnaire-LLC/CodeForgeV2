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
  "particles": [{ "target": "[data-cf=tile][data-module=chat]", "count": 40, "from": "top", "direction": 90, "speed": [20, 45], "size": [1, 2.5], "colors": ["#43eddc"], "glow": 6 }],
  "customCss": "[data-cf=brand] { text-transform: uppercase }"
}

Colors are #rrggbb. Every mode needs all of these: ${THEME_TOKENS.join(", ")}. Text must read on card, bg, hover and active (4.5:1), and accent-text on accent.

Optional colors (left out, they are mixed from the ones above): ${THEME_EXTRA_TOKENS.join(", ")}.

style (all optional): fontUi and fontCode are font stacks; radius 0–24 px; density compact, normal or roomy; canvas plain, dots or grid (the board behind its tiles).

fonts (optional, up to 12): font files the theme carries, so it looks the same on every computer. Each has a family (the name to use in style.fontUi, style.fontCode or the CSS), an optional weight ("400", or "100 900" for a variable font) and style ("normal" or "italic"), and its bytes in one of: path (an absolute path to the file on this computer), data (base64), or file (a file beside the theme in the themes folder). WOFF2, WOFF, TTF or OTF, up to 2 MB each and 8 MB together. Fonts from the internet cannot load.

images (optional, up to 64): artwork the theme carries, for frames, crests, textures, tabs and icons, at full size: no need to shrink it into the CSS. Each has a name (lowercase letters, digits and hyphens) and its bytes as a font's are: path, data or file. PNG, JPEG, WebP, GIF or AVIF, up to 4 MB each and 16 MB together. The CSS uses one as var(--image-<name>), a url() ready for background or border-image: [data-cf=tile]::after { border-image: var(--image-frame) 48 / 24px stretch }.

shader (optional): a GLSL ES 3.00 fragment shader drawn live behind the sidebar and the board, written as Shadertoy's mainImage(out vec4 color, in vec2 coord). It gets iTime, iTimeDelta, iFrame, iResolution, iMouse, and the theme's colors as vec3 cfBg, cfCard, cfText and cfAccent (0 to 1). opacity 0–1 (default 1), speed 0–4 (0 holds it still), scale 0.25–1 (share of pixels drawn, default 0.5). It shows wherever tiles and the sidebar are see-through, so give them translucent backgrounds in customCss to let it through. It holds still when the system asks for less motion, and each device can turn shaders off. It also knows what the app is doing: cfEventAge[CF_SENT] is the seconds since a message was last sent (a million if never), cfEventAt[CF_SENT] where (in the shader's pixels, as coord), and the same for CF_REPLIED, CF_FAILED, CF_ASKED, CF_OPENED, CF_FOLD and CF_UNFOLD; cfState is the open thread's state (CF_IDLE, CF_RUNNING, CF_NEEDS_INPUT or CF_ERROR) and cfStateAge the seconds it has been so. A ring spreading from the send button: float t = cfEventAge[CF_SENT]; if (t < 1.0) { float d = length(coord - cfEventAt[CF_SENT]) - t * 600.0; color.rgb += cfAccent * smoothstep(12.0, 0.0, abs(d)) * (1.0 - t); }

preview (optional): the name of one of its images, a picture of the theme in use (about 480 × 300, WebP), shown in place of its colors where themes are listed. Take it once the theme is done.

particles (optional, up to 8 emitters): the app keeps count (1–150) particles alive in every element target (a CSS selector, such as the hooks below; at most 8 elements each) matches, drawn over it and clipped to it, so they follow it. from is where each is born: area (anywhere in it, the default), top, bottom, left or right (just outside that side). direction is the way it travels in degrees (0 right, 90 down, 180 left, 270 up; default 90), give or take spread degrees (default 20). speed (pixels a second, default [20, 50]), size (diameter in pixels, default [1, 3]) and life (seconds, default [4, 8]) are a number or a [least, most] range each particle picks from. colors: up to 6 #rrggbb, each particle takes one (default the theme's accent). opacity 0–1 (default 0.8); glow, a soft light around each in pixels (0–32); twinkle, how much each flickers (0–1); sway, how far each wavers across its path in pixels (0–80); image, one of the theme's images drawn as each particle in place of a dot, size being its width (up to 400). blend add adds their light to what is under them (glows, energy). region [left, top, width, height] in pixels keeps them to part of the element, and feather (pixels) fades them out toward its edges. zIndex (-1 to 10) draws them inside the element at that z-index, under the theme's own layers with a higher one (say a crest in its ::before with z-index 5), in place of over the whole page; the element must be positioned. Each fades in and out over its life. Their layer is [data-cf=particles]; particles stop when the system asks for less motion, and each device can turn them off with shaders. Keep them faint where there is text to read.

customCss is added after the app's own styles. Animations (@keyframes) work here; wrap them in @media (prefers-reduced-motion: no-preference) so they stop for people who ask for less motion. Aim it at these attributes, which stay stable: [data-cf=topbar], [data-cf=brand], [data-cf=sidebar], [data-cf=search] (the sidebar's search), [data-cf=project] (a project's row in the sidebar), [data-cf=thread] (the open one has aria-current=page), [data-cf=thread-icon] (its data-provider names the thread's agent: claude, codex, acp:<agent id>, or empty when the account is gone; draw each provider its own way rather than by the row's place), [data-cf=main], [data-cf=tile], [data-cf=tile-head], [data-cf=tile-title], [data-cf=tab] (the open one has aria-selected=true), [data-cf=composer], [data-cf=composer-head], [data-cf=composer-bar], [data-cf=attach], [data-cf=send], [data-cf=user-message], [data-cf=meter] and [data-cf=meter-fill] (usage and context bars; the fill's width and color are inline, so override its color with !important), [data-cf=stage] (behind the sidebar and board), [data-cf=backdrop] (the shader's canvas); buttons are [data-slot=button], fields [data-slot=input], [data-slot=native-select] and [data-slot=textarea]. Use the color variables (var(--accent) and so on) so the theme's light and dark modes both work.

Events and state, for animations that play when something happens: the moment it happens, the root and the element it happened at get its word in data-cf-event, kept until the animations it starts have run (at most ten seconds), so [data-cf-event~=sent] [data-cf=send] { animation: launch 0.6s } plays each time a message is sent. The words: sent (on [data-cf=composer], also when steering), replied (a turn finished; on the chat tile), failed (a turn failed; the chat tile), asked (the agent wants an answer or an approval; the chat tile), opened (a thread opened; the root only), fold and unfold (on the [data-cf=tile]). States last instead: the root's data-cf-state is the open thread's idle, running, needs-input or error, and each [data-cf=thread] in the sidebar has its own data-state; a folded tile has data-folded. :root[data-cf-state=running] [data-cf=send] { animation: glow 1.2s infinite alternate } pulses the send button while the agent works. The shader gets the same events and state (see shader).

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
