# 02 — Architecture

## Processes

```
Desktop shell (Electron main) ──spawns──▶ Server (Node) ──spawns──▶ Agent processes, PTYs, git
        │                                     ▲   ▲
        ▼ loads                               │   │ WebSocket + HTTP (authenticated)
Web client (React) ───────────────────────────┘   └── Remote browsers / other devices
```

- **Server** is the only process that touches the workspace, agents, terminals, Git and the
  database. It runs identically headless (CLI `serve`) or bundled in the desktop app.
- **Web client** is a static bundle. It is served by the server in headless mode and loaded by
  Electron in desktop mode. It talks to the server only through the shared client runtime.
- **Desktop shell** adds native things only: window, menus, tray, notifications, file drag,
  update, secure storage, opening the user's editor. It never has its own copy of domain logic.

## Packages (pnpm workspace)

| Package | Responsibility | May depend on |
|---|---|---|
| `contracts` | Zod schemas and inferred types for every wire message, entity and error code. No logic beyond small pure helpers | nothing |
| `shared` | Small pure utilities (paths, ids, text, time), no framework code | contracts |
| `core` | Domain engine: decide, reduce, commit, jobs, sessions, streams. Pure where possible; I/O behind interfaces | contracts, shared |
| `providers-claude`, `providers-codex` | One adapter each | contracts, shared, core's adapter interface |
| `server` | Wires core + adapters + SQLite + git + pty + HTTP/WS. CLI entry | all server-side packages |
| `client-runtime` | Connection, reconnect, subscriptions, local state, command helpers; no React | contracts, shared |
| `web` | React UI | client-runtime, contracts |
| `desktop` | Electron shell | web (built output), server (bundled) |

**Dependency direction is one-way and enforced by a lint rule or a package-boundary check in CI.**
`core` never imports `server`; `web` never imports `core`; adapters never import `server`.
Adapters reach host abilities (spawn a process, read config, log, get a secret) through a
host interface passed in by the server.

## Cross-cutting rules

1. **No ambient globals.** Dependencies (clock, id generator, database, logger, filesystem, process
   spawner) are passed explicitly so tests can fake them.
2. **Errors are values at boundaries.** Core operations return typed results with stable error
   codes. Transport maps codes to wire errors. Never leak stack traces or file paths to clients
   beyond what the user needs.
3. **Logging** is structured JSON lines to a rotating file plus pretty console in dev. No
   conversation content or secrets in logs at default level.
4. **Config** lives in one settings file per scope: environment settings (server-owned), project
   overrides (server-owned), client preferences (client-owned). A missing or unreachable scope
   never silently falls back to another environment's values.
5. **Time and ids**: IDs are UUIDv7 strings with a short type prefix for readability in logs
   (for example `thr_`, `run_`). Timestamps are UTC milliseconds.
6. **Versioning**: the server reports a protocol version and a minimum client version; clients
   report theirs. Mismatches degrade gracefully (see 08).
7. **Data directory**: one root per install (`CODEFORGE_HOME`, default under the user profile).
   Dev builds use a different root from installed builds so development never touches real data.

## What must never happen (bug classes to design out)

- A side effect (spawn a process, git write, network call) inside a database transaction.
- Matching a provider's native ids globally instead of scoped to instance + session + thread.
- A client mutation that works in one entry point (chat) but not another (palette, shortcut).
- A one-way state change with no way back (archive without unarchive).
- Killing processes by name pattern. Only ever kill a handle the server itself spawned.
- Baking an origin (host/port) into the web bundle. The client uses the origin it was loaded from,
  or an explicit pairing target.
