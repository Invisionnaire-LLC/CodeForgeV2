# CodeForge — Build Specification

A behavioral and architectural specification for building CodeForge from an empty repository.
It contains **direction, contracts, rules and acceptance criteria — no source code.**

## How to use this spec (read first)

You are an engineer or coding agent building CodeForge from scratch.

**Clean-room rules**

1. Build only from this spec, public documentation of the libraries and protocols named here, and your own design.
2. Do **not** open, copy, paste or paraphrase code from any other coding-agent GUI project (including the project this fork came from). If you already have it open, close it.
3. Use the names in this spec. Do not import naming schemes from elsewhere.
4. Where this spec says "verify against current docs", the external protocol or SDK is the authority, not this spec. Read the real docs and record what you find in `notes/` in the new repo.
5. Where the spec is silent, choose the simplest thing that satisfies the stated behavior and write the choice down in `notes/decisions.md`.
6. Every rule marked **MUST** has an automated test. Rules marked **SHOULD** need a written reason to skip.

**Reading order:** 01 → 02 → 03 → 04 → 14 → 06 → 05 → 07 → 08 → 09 → 10 → 11 → 12 → 13 → 15.
Build in the order given in 13. 14 is the reference you will return to most; 15 is what "done"
looks like for each milestone.

## Decisions already made

| Topic | Decision | Why |
|---|---|---|
| Language | TypeScript (strict), Node 22+ | One language across server, web, desktop |
| Server style | Plain TypeScript, small functions, explicit dependency passing. **No Effect library.** | Lower learning cost; the core is small enough not to need it |
| Schemas / validation | Zod, one shared package, schemas are the single source of wire types | Types inferred, never hand-written twice |
| Database | SQLite, WAL mode. Prefer Node's built-in `node:sqlite` if the shipped Electron/Node version supports it unflagged; otherwise `better-sqlite3`. Record the choice | Avoid native-module packaging pain where possible |
| Transport | One HTTP server: WebSocket for streams and commands, HTTP for history pages, assets, health | Simple, proxy-friendly |
| Web UI | React + Vite + TypeScript, TanStack Router, a small store library (Zustand), CSS variables for theming, Tailwind allowed | Common, fast, well documented |
| Desktop | Electron wrapping the same web client; bundles and supervises the server as a child process | One UI codebase |
| Monorepo | pnpm workspaces. Packages listed in 02 | |
| Providers v1 | Claude Code (via its official Agent SDK) and Codex (via its app-server protocol). A generic Agent Client Protocol (ACP) adapter is milestone 8 | Two real providers prove the abstraction |
| Remote v1 | Local desktop plus LAN/remote browser access with token pairing, over the same server. Tailscale/SSH tunneling are later | Pairing and scopes are built in from day one so remote is not a rewrite |
| Environments | One server = one environment. A client can connect to several environments, but v1 UI shows one at a time | Keeps the stream design simple |
| Event log | Kept as a bounded audit and replay tail. **Projections (current-state tables) are the source of truth** | Cheap to debug, no rebuild-from-log machinery |
| i18n | All user-facing strings go through a catalog from day one. Ship English only in v1 | Retrofitting is expensive; translating is not |
| Auth data | Never stored in the project database in plain text; OS keychain behind an interface | |
| Paired devices | read + run scopes with a **supervised mode ceiling** by default | run on a full-access thread is shell access |
| File reads | Confined to project roots, except for admin-scope clients (the local desktop) | Agents cite temp files; phones should not read the disk |
| Fork features in v1 | Accounts with setup terminals, project actions, theme import, card layout, context indicator | They are why the fork exists |

## What is verified and what is not

- Architecture rules, traps and budgets come from experience running this kind of app and are
  meant to be followed as written.
- Claude Agent SDK and Codex app-server details are written from memory of their public
  protocols. Verify them against current docs (rule 4) before building M2 and M5.
- Starting numbers (sizes, limits, timeouts) are defaults to measure against, not measured
  values. Record the real numbers in `notes/` as milestones set them.

## Document map

| File | Contents |
|---|---|
| 01-product-and-scope.md | What CodeForge is, users, v1 scope, explicit non-goals |
| 02-architecture.md | Processes, packages, ownership rules, dependency direction |
| 03-domain-and-state.md | Entities, lifecycles, IDs, state machines |
| 04-orchestration-core.md | Commands, events, projections, jobs, recovery — the heart |
| 05-providers.md | Adapter contract, capabilities, Claude and Codex direction, traps |
| 06-persistence.md | SQLite layout, migrations, retention |
| 07-workspace-git-checkpoints.md | Files, terminals, Git, worktrees, checkpoints, rollback |
| 08-transport-auth.md | Streams, RPC, pairing, scopes, versioning |
| 09-client-runtime.md | Shared client state engine used by web and desktop |
| 10-web-ui.md | Screens, behaviors, performance rules, theming |
| 11-desktop.md | Electron shell, server supervision, updates, packaging |
| 12-quality-and-testing.md | Test layers, fixtures, performance budgets, lint rules |
| 13-milestones.md | Ordered build plan with acceptance criteria |
| 14-contracts-catalog.md | Every command, service call, event, item kind, stream message, error code, capability, setting and default shortcut |
| 15-scenarios.md | User stories with expected results; each becomes an end-to-end test |

## Product vocabulary used in this spec

| Term | Meaning |
|---|---|
| Environment | One running CodeForge server plus the machine, files, credentials and data it owns |
| Project | A directory on an environment that threads work in |
| Thread | A durable conversation with one agent about a project; survives agent process exits |
| Run | One user message and the agent's full response cycle |
| Item | One piece of a run's output: text, tool call, command, file change, plan, notice |
| Ask | A moment where the agent needs the user: an approval or a question |
| Provider | An agent runtime CodeForge controls (Claude Code, Codex, ...) |
| Instance | One configured provider with its own account/settings; several instances can share a provider kind |
| Session | A live agent process attached to a thread |
| Job | A durable record of a side effect to perform after a commit |
| Checkpoint | A saved workspace snapshot for a run, used for diffs and rollback |
