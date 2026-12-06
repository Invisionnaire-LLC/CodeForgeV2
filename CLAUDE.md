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
- Web changes: `pnpm --filter @codeforge/web build`, then `pnpm budgets:web`, and check the change in a
  browser against the dev server (`packages/server/src/main.ts serve`, port 4319).
- Record decisions and deviations from the spec in `notes/decisions.md` (numbered, newest last), and
  add rule → test rows to `docs/rules-checklist.md`. Security items: `docs/security-checklist.md`.

## Conventions that bite

- User-facing text lives only in `packages/web/src/i18n/en.ts`. Use `t("key")`, with ICU-style plurals
  (`{count, plural, one {…} other {…}}`). The boundary check refuses literal UI text, and `pnpm i18n`
  refuses unused keys and server notice keys missing from the catalog.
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

- Milestones M0–M7 are done (see `notes/decisions.md`). M8 (extensions) is in progress: scheduled
  tasks (decisions 128–134) and the generic ACP adapter (`providers-acp`, decisions 135–150,
  checked with Claude Agent over ACP) and GitLab merge requests through `glab` (decisions 151–154)
  are done. Left: MCP tools exposed to agents, Tailscale/SSH helpers, more languages, built-in
  preview.
- ACP agents are data in `contracts/src/acp.ts`; `e2e/src/fixtures/fake-acp-agent.mjs` is a small
  ACP agent for tests and hand checks (add an `acp:custom` account: command `node`, argument the
  script's path).
- Windows, macOS (arm64) and Linux (x64) packages build, pass their budgets and the `--smoke` test
  (decisions 124–127). On a fresh Mac, Electron's binary may not download during `pnpm install`:
  run `node install.js` in `node_modules/.pnpm/electron@*/node_modules/electron`.
- Open: code signing, notarization and auto-update; app icons; theme install from GitHub (needs a
  sandboxed JS engine); `pendingBackgroundWork` and wake runs; hand walks of S31, S35, S40 and S50
  (set aside by the user for now).
