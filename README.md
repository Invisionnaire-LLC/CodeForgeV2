# CodeForge

A fast, minimal desktop and browser GUI for coding agents (Claude Code, Codex). The build
specification is in [`Specs For building/`](Specs%20For%20building/README.md). Decisions the spec
left open are in [`notes/decisions.md`](notes/decisions.md).

## Layout

| Package                     | Role                                                                                |
| --------------------------- | ----------------------------------------------------------------------------------- |
| `packages/contracts`        | Zod schemas: the wire vocabulary (ids, commands, events, streams, errors, settings) |
| `packages/shared`           | Pure utilities: id generator, clock, scheduler, result type, logger interface       |
| `packages/core`             | Domain engine: deciders, reducers, commit, job runner, sessions, replay provider    |
| `packages/server`           | Node server: SQLite store, HTTP + WebSocket, streams, CLI (`codeforge-server`)      |
| `packages/providers-claude` | Claude Code adapter (Agent SDK): translator, session, fixture player                |
| `packages/providers-codex`  | Codex adapter (`codex app-server`, JSON-RPC over stdio): client, translator, probe  |
| `packages/client-runtime`   | Framework-free client: connection, stores, commands                                 |
| `packages/web`              | React + Vite client                                                                 |
| `packages/desktop`          | Electron shell: supervises the bundled server, window, notifications, installer     |
| `packages/e2e`              | Integration tests: real server driven through the real client                       |

## Commands

Requires Node 22.18+ and pnpm.

```sh
pnpm install
pnpm verify          # lint + typecheck + boundaries + unused code + tests
pnpm test            # tests only
pnpm format          # apply formatting and safe lint fixes
node packages/server/src/main.ts serve     # server on http://127.0.0.1:4319 (dev data dir)
                                            # it prints a one-time link that signs a browser in
node packages/server/src/main.ts pair      # another sign-in link (works while the server runs)
node packages/server/src/main.ts devices   # list devices; "devices revoke <id>"
pnpm --filter @codeforge/web dev            # UI on http://localhost:5173, proxied to the server
pnpm --filter @codeforge/desktop dist       # Windows installer in packages/desktop/dist (budget-checked)
pnpm --filter @codeforge/desktop smoke      # install it, smoke-test the installed app, uninstall
```

Remote access is off by default. Headless: `serve --host 0.0.0.0 --allow-lan` (plain HTTP; pair
only devices you trust). Desktop: CodeForge menu → Allow remote access.

Set `CODEFORGE_RECORD_FIXTURES=<folder>` before `serve` to record sanitized Claude sessions as
replayable test fixtures.
