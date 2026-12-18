# CodeForge — notes for Claude

A desktop and browser GUI for coding agents (Claude Code, Codex). The build spec is in
`Specs For building/` (milestones in `13-milestones.md`, scenarios S01… in `15-scenarios.md`).
The package layout and commands are in `README.md`.

## Git workflow

- Commit everything and push straight to `main` (`origin` = github.com/Invisionnaire-LLC/CodeForgeV2,
  private). No feature branches, no pull requests, unless the user says otherwise.
- Commit when the user asks, or when a piece of work is finished and verified.

## Before calling work done

- `pnpm verify` passes: Biome, typecheck, package boundaries plus the UI-string check, `pnpm i18n`
  (catalog completeness), knip (no unused exports), and all tests.
- Web changes: `pnpm --filter @codeforge/web build`, then `pnpm budgets:web`. The user looks at the
  app themselves, so check in a browser (dev server: `packages/server/src/main.ts serve`, port 4319)
  only when tests, the typecheck and the build cannot show that the change works.
- Record decisions and deviations from the spec in `notes/decisions.md` (numbered, newest last), and
  add rule → test rows to `docs/rules-checklist.md`. Security items: `docs/security-checklist.md`.
- `TODO.md`: when something is done, tick its box (`[x]`) or strike it through; do not delete it.
  Remove a section only once every item in it is done.

## Conventions that bite

- User-facing text lives only in `packages/web/src/i18n/en.ts`. Use `t("key")`, with ICU-style plurals
  (`{count, plural, one {…} other {…}}`). The boundary check refuses literal UI text, and `pnpm i18n`
  refuses unused keys and server notice keys missing from the catalog.
- Every key also needs its Spanish text in `i18n/es.ts` (the typecheck fails without it), with the
  same placeholders and plurals (`pnpm i18n` compares them).
- Core is pure: deciders and reducers do no I/O. Every event type needs a reducer, and client-visible
  changes need handling in `client-runtime/src/state.ts`. Shell-stream event prefixes are listed in
  `server/src/net/connection.ts` (`isShellEvent`): add new ones there or clients never see them.
- Schema changes are new numbered migrations in `server/src/db/migrations.ts`; never edit one that
  has shipped.
- New buttons register the same action in the command registry (`web/src/commands/registry.ts`,
  `useAction`) so the palette matches the UI (S71).
- When editing files from scripts, write `\n` and `\b` escapes carefully: earlier edits produced real
  newlines and a backspace byte inside TypeScript strings and regexes.

## Where things stand

- Milestones M0–M8 are done (see `notes/decisions.md`). M8 covered scheduled tasks (decisions
  128–134), the generic ACP adapter (135–150), GitLab merge requests through `glab` (151–154), the
  built-in preview (155–157), CodeForge's MCP tools for agents (158–163), Tailscale/SSH helpers
  (164–166) and Spanish (167–169).
- The thread page is a board of modules on a 12 × 12 snap grid (decision 182), one board for every
  thread in every project (decision 190, `board.set`, table `board`). Board
  rules live in `contracts/src/board.ts` (`boardProblem`), edits in `web/src/board/grid.ts`, and
  the modules in `web/src/board/modules.tsx`: a new module is a new entry there plus its sizes in
  `MODULE_SPECS`.
- A thread can start without a project (decision 313): the server makes one `scratch` project,
  "No project", rooted at `<data folder>/scratch` (`server/src/scratch.ts`), and each of its
  threads works in a plain folder of its own there, held in `thread.worktree` with an empty
  `branch`. `thread.promote` turns such a thread into a project rooted at its folder (decision
  314), and `thread.move` moves one into an existing project, with a handoff because its folder
  changes (decision 315).
- The To-do module lists the `TODO.md` at the top of the thread's folder, or another Markdown
  checklist picked in its bar (decision 366): `server/src/services/todo.ts` adds an item or ticks
  a box, nothing else (decision 240).
- The Usage window reads the CLIs' own session history (`server/src/usage/`, decision 229) and
  prices it from LiteLLM's table (`usage/prices.ts`, kept in `model-prices.json` in the data
  folder). The server's only other request to the internet on its own reads each signed-in
  Claude account's usage windows from Anthropic with the CLI's own token (`usage/claudeLimits.ts`,
  decision 256); tests and replay-only runs leave it off.
- A Claude account lists its claude.ai connectors and can turn them off (decision 272): the
  adapter reads them from the session (`providers-claude/src/connectors.ts`) and starts sessions
  with the off ones denied; the switch is `instance.setConnectors`.
- It also lists the MCP servers set up on the server's machine for Claude Code (`~/.claude.json`)
  and the Claude desktop app, read only (`server/src/mcp/`, decision 280), with those of Claude
  Code's plugins that are on and each project's own (`.mcp.json`; decision 311), which only that
  project's threads use; they are off until turned on (`instance.setLocalMcp`), and their
  configurations never leave the server.
- Claude sessions get the skills in `~/.claude/skills`, with those synced from claude.ai accounts,
  through a plugin of links in the data folder (`server/src/skills.ts`, decision 343); the user's
  settings stay out.
- Agents reach CodeForge's tools through a loopback MCP server (`server/src/agentTools.ts`); the
  text it injects is budgeted at 3 KB (`agentTools.test.ts`, `notes/budgets.md`).
- ACP agents are data in `contracts/src/acp.ts`; `e2e/src/fixtures/fake-acp-agent.mjs` is a small
  ACP agent for tests and hand checks (add an `acp:custom` account: command `node`, argument the
  script's path).
- CI runs only when started by hand, `gh workflow run ci.yml` (decision 260): the repository is
  private and the user does not want to pay for Actions minutes, so never re-enable push or pull
  request runs unless they ask. It runs verify on Linux, Windows and macOS and builds the three
  desktop packages (payload budgets, `--smoke`). Without it, `pnpm verify` here covers only this
  machine's platform (decisions 200–202); start a run only when the user asks.
- The desktop `--smoke` test reads `data-connection` on the page's root element, which the web
  client's `AppShell` sets; it does not read text (decision 201). Without installing anything:
  `pnpm --filter @codeforge/desktop dist`, then `node scripts/smoke.ts --unpacked` in
  `packages/desktop`.
- Windows, macOS (arm64) and Linux (x64) packages build, pass their budgets and the `--smoke` test
  (decisions 124–127). On a fresh Mac, Electron's binary may not download during `pnpm install`:
  run `node install.js` in `node_modules/.pnpm/electron@*/node_modules/electron`.
- macOS builds can be signed and notarized: `pnpm --filter @codeforge/desktop dist:mac:signed`
  (Invisionnaire LLC Developer ID; the App Store Connect key from `~/.appstoreconnect/asc-account.env`).
  Plain `dist:mac` and CI stay unsigned. The app icon is in `packages/desktop/resources/`.
- Themes (decisions 368, 369): 16 base colour tokens and 32 optional ones
  (`THEME_EXTRA_TOKENS`, mixed in `styles.css` when left out), a `style` (fonts, radius,
  density, canvas), and CSS aimed at `data-cf` hooks. Cyber is built in (`theme/builtin.ts`).
  Other apps install themes through `<data folder>/themes` (`server/src/themeFolder.ts`) or the
  stdio MCP server `codeforge-server mcp` (`server/src/themeMcp.ts`); Appearance connects
  Claude Desktop to it. A theme carries its own font files (decision 371: kept by content in
  `<data folder>/theme-fonts`, `server/src/themeFonts.ts`, read through `themeFile.ts`) and a
  GLSL shader drawn behind the sidebar and board (decision 373: `web/src/theme/shader.ts`,
  `components/ThemeBackdrop.tsx`; each device can turn shaders off).
- Custom modules (decision 319): agents save board modules with `save_module`; a module is
  a record (`contracts/src/modules.ts`, table `custom_modules`) whose page runs in the
  `show_page` frame and reaches the app only through `window.codeforge`
  (`web/src/board/moduleBridge.ts`, `ModuleFrame.tsx`). On the board its kind is
  `custom:<id>`, and the board rules get its sizes through `specOf`.
- Module powers (decision 323): beside its reads a module may ask for `feed`, `act`, `write`,
  `run` and `network` (`hasPower` in `contracts/src/modules.ts`). `act`, `write` and `run` start
  off until the user switches them on in Your modules (`module.setPower`); writes go through
  `files.write`, commands through `terminal.exec` (`server/src/services/exec.ts`), and a network
  page gets a wider content policy from a signed `&net=1` address.
- Artifacts (decision 360): agents make pages, documents and spreadsheets with `save_artifact`;
  each version is a `page` item (`contracts/src/artifacts.ts`, `server/src/artifacts.ts`). While one
  is open, `web/src/board/ArtifactView.tsx` stands in for the board; formulas are worked out in
  `web/src/board/sheet.ts`.
- Images Codex looks at, makes or gets from a tool show in the thread (decision 329): the server
  copies each when its item completes (`server/src/agentImages.ts`, `<data>/images`), the item's
  payload lists the copies (`keptImages` in the contracts), and `web/src/components/AgentImages.tsx`
  draws them. `e2e/src/fixtures/fake-codex.mjs` is a stand-in `codex app-server` for tests and
  hand checks.
- The Sub-agents module (decision 333) draws the thread's `subagent` items: the adapters keep each
  one's tokens, model and state in its payload. Claude's exact totals come from the transcript the
  CLI names when one ends (`server/src/usage/agentTokens.ts`); Codex's come from the subagent's own
  thread on the same connection (`agentNotification` in `providers-codex/src/translate.ts`).
  Each row shows its Pixeling (decision 356), drawn by `web/src/pixelings/`, a port of the
  Pixelings Core project's renderer.
- Set aside, listed in `TODO.md`: theme install from GitHub, auto-update, `pendingBackgroundWork`
  and wake runs, hand walks of S31, S35, S40 and S50.
