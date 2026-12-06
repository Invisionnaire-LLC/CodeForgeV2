# 10 — Web UI

## Look and feel

Calm, dense, keyboard-first, closer to a code editor than a chat toy. A card-style layout with
matching left and right panels, generous rounding, and a restrained palette. Everything themeable
through CSS variables. Respect the OS reduced-motion setting.

## Layout

The workspace is a row of rounded **cards** under a thin top bar: sidebar, left panel, chat, right
panel. Left and right panels are the same component with the same tabs.

- **Sidebar card:** a header (app icon, thread search, add project, new thread, collapse) that
  stays in place when collapsed; project groups with thread lists (status dot, title, branch chip,
  account icon, unread badge, pinned section, archive filter). Footer: settings, the
  default-account picker for new threads (05), usage, environment/devices status. On macOS the
  header clears the window controls except in fullscreen.
- **Collapsed sidebar:** a narrow rail of thread icons grouped under each project's icon. Each
  shows its account icon with a colored ring while running or needing input; click opens the
  thread; right-click opens the thread menu.
- **Chat card:** timeline and composer, centered in the space left of the details card, at most
  768 px wide, never sliding under the details card.
- **Thread details card** (toggle in its corner, grows from and shrinks into it): title, account
  and model, modes, branch and git actions, PR status, the context indicator, and the project
  actions list (sortable rows: icon, name, setup/on-settle tags, running dot, shortcut, edit on
  hover, click to run, "add" row).
- **Left and right panels (toggle, resizable):** tabs for Diff, Files, Terminal and Plan (Preview
  later). A tab lives on one side at a time. Panel state is stored per thread and per side.
  Default width 320 px, minimum 240 px. A new tab opens on the side whose add menu was used.
  Project files stay together on one side, with the file tree on the panel's outer edge; closing
  the last open file brings the tree back.
- **Terminal drawer:** docked at the bottom, independent of the panels (see Terminal).
- Panels remember sizes per client. Narrow widths collapse panels into overlays; phone-width
  browsers get a single-column layout with a bottom sheet for panels.

## Routes

`/` (project/thread picker or last thread), `/thread/:id`, `/settings/*`, `/pair` (accept a pairing
offer), `/onboarding`. Deep links open the correct thread after connect. Back/forward restores
panel state.

## Timeline behavior

- Virtualized list; stable item keys; scroll anchoring so streaming does not yank the view; a
  "jump to latest" pill when scrolled up; load older pages on scroll up.
- Item renderers: assistant text (markdown with code highlighting, copy buttons, local file path
  links open in the file panel), reasoning summaries (collapsed), command items (command line,
  streaming output with a cap, exit code, rerun-in-terminal action), file-change items (per-file
  summary with expand to inline diff), tool calls (name, summary, expandable), plan cards
  (accept/reject/refine), subagent groups (collapsible tree), notices, usage footer per run.
- Asks render inline at the point of need and are also surfaced in the sidebar and as a desktop
  notification; they can be answered from either. Approvals show the exact command or diff and
  the provider's native options.
- Failed runs show the classified reason with the right action (re-login, wait until reset time,
  retry). Never a raw stack.
- Every item type has a "unknown kind" fallback so newer servers never break the UI.

## Composer

- Rich text input with markdown shortcuts; `@` file mentions from the project tree; `/` commands
  and provider skills when the provider advertises them; paste or drag images and files as
  attachments (previews, size limits, removal); drafts saved per thread; undo grouping sensible.
- Send, queue (when busy), steer (when supported), and stop controls change with run state; the
  primary button never lies about what it will do.
- Model picker, effort/option controls driven by the provider catalog; mode toggles shown only
  for supported modes. Disabled options explain why on hover.
- Keyboard: Enter send (configurable), Shift+Enter newline, Esc to stop/close, history recall.

## Diff and files

- Diff panel: per run, per thread, per file; unified and split views; collapse unchanged context;
  comment on lines to send review comments back to the agent as context; virtualized for large
  diffs; large-file fallback.
- File tree lazy-loaded with search; file preview with syntax highlighting and a "reveal in
  editor" action.

## Terminal

Terminal emulator component (xterm-class library) with fit-to-panel, theme sync, scrollback
restore on reconnect, link detection, tabs, rename, kill. Tabs can be split into groups, side by
side or stacked; group headers appear only for split groups. With a single terminal, its actions
(split, new, close) sit in a slim bar on top instead of floating over output. On touch devices,
controls sit clear of the resize handle. Setup/sign-in terminals open in the drawer with the
command typed but not run.

## Context indicator

A "Context" row in the thread details card, fed by `usage.updated`. A bar fills as the context
window is used, with a tick at the provider's auto-compaction threshold when it is below the
maximum. The label reads "used / max" (or the count alone when the window size is unknown),
formatted 999, 1.2k, 12k, 1.2m. Amber from 80% used, red from 90%. The tooltip gives exact counts
and whether and when the provider compacts automatically. Provider usage-limit meters (shown
where a provider reports them) turn amber at 20% remaining and red at 10%. Manual compaction is
later and only for providers that support it.

## Notifications

Asks, finished runs and failures notify when the thread is not visible: a desktop notification
(desktop shell) or a browser notification (web, after the user grants permission), plus an
optional sound. Clicking opens the thread. Each kind can be turned off in settings. A run that
finishes while its thread is visible does not notify.

## Command palette and shortcuts

One registry of actions (id, label, default shortcut, availability predicate) drives the palette,
menus and shortcuts. User-rebindable, with conflict detection and a settings screen. Anything
available as a button must also be available from the palette.

## Settings

Providers (instances, setup, auth state, catalogs), Appearance (theme, font, density, code font),
Keybindings, Notifications, Environment (data location, remote access, devices, pairing),
Advanced (log level, diagnostics). Settings state which scope they edit (this client, this
environment, this project). Imported themes: see "Themes" below.

## Themes

A theme is a set of CSS-variable tokens for light, dark or both, plus optional custom CSS, a
background image and a preview thumbnail. Built in: light, dark, system. Installed themes are
stored on the server (one file per theme plus images in the data directory) so every client of
that environment can use them; the selected theme is per client.

- **Pick and preview:** the theme list in the palette and in settings applies each theme live as
  the user moves through it; Enter keeps it, Esc reverts. Thumbnails fall back from preview image
  to background image to a swatch of the colors. A theme made for one mode switches the app to
  that mode.
- **Import a VS Code theme file** (JSON with comments, up to 256 KB): it qualifies if it has
  workbench color keys or token colors; the editor background is required. Light or dark comes
  from the declared type, else from background luminance. The accent is the first focus, button,
  link, badge or progress color with visible contrast against the surfaces. Text colors that miss
  4.5:1 contrast fall back to black or white. Translucent colors are blended onto their surface.
  Light and dark files of the same theme pair into one two-mode theme.
- **Install from a public GitHub repository** (owner/repo or a link to a folder): first look for
  native CodeForge theme files (JSON, bounded count, skipping dependency and build folders) and
  sibling images; otherwise look for Claude Code theme plugins. Plugin code is untrusted: run it
  only in an isolated JavaScript engine compiled to WebAssembly, with no file, network or host
  access, a few seconds of CPU, a memory cap and a fresh engine per plugin; record every theme it
  sets and map its gray ramp and accent/danger/warning colors onto CodeForge tokens. Drop a
  palette that lacks the colors the mapping needs. Report per theme: installed, updated, failed,
  and features not carried over (sounds, pointer effects, message styles).
- **Limits** (starting values): 64 installed themes, 16 MB background, 4 MB thumbnail, 100k
  characters of custom CSS, network requests time out after 20 s. Images are written first and
  the theme published last, so a failed install leaves nothing behind. Reinstalling replaces.
- **Uninstall** asks first, removes files, and moves every client using it back to the default.
- **Animated (shader) backgrounds** are the one sanctioned exception to the no-repaint rule: opt-in
  per theme, capped at 30 fps, paused when the window is hidden, a single still frame under reduced
  motion, and skipped silently if the shader fails to compile.
- Agent-driven theme changes (an agent setting the app theme through CodeForge tools) arrive with
  MCP tools in M8.

## Reverse states

Every way into a state has a visible way out: archive/unarchive, pin/unpin, collapse/expand,
dismiss/restore notice, queue/unqueue a message, paused/resumed queue (a visible "resume queue"
bar above the composer), enable/disable instance, pair/revoke device.

## Performance rules

- Long threads (10k+ items) scroll smoothly; opening a thread paints within a budget (see 12).
- No continuously repainting animations (the only exception is an opt-in theme shader
  background, see Themes); no animation on elements that stream. Use CSS
  transitions for state changes only.
- Selectors are narrow; lists are virtualized; markdown rendering is memoized per item and
  incremental for the streaming item; syntax highlighting runs in a worker for large blocks.
- Images and diffs are lazy. Timeline never holds more than a bounded number of DOM rows.
- Measure with a render-count test harness in CI.

## Accessibility

Keyboard reachable everything, visible focus, ARIA roles for tree, list, dialog, live regions for
streaming status (polite), contrast checked for built-in themes, no color-only status.

## Internationalization

All strings go through a message catalog with ICU-style plurals; no string concatenation for
sentences; dates and numbers via Intl. Ship English only in v1 but a CI check fails on any string
literal in JSX that is not a catalog key or an explicit ignore.
