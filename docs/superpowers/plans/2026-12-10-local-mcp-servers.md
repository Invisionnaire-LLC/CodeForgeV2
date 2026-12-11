# Local MCP Servers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude accounts list the MCP servers set up on this machine for Claude Code and the
Claude desktop app, each off until turned on, and sessions start with (and switch live to) the on
ones.

**Architecture:** A server-side reader parses `~/.claude.json` and `claude_desktop_config.json`
and keeps full configurations in server memory. Accounts carry only names, source, transport and
state (`InstanceView.localMcp`) and the names turned on (`localMcpOn`). The Claude adapter adds the
on servers to `mcpServers` at session start, switches open sessions through `toggleMcpServer` /
`setMcpServers`, and reports their state from the status reads the connector watcher already makes.

**Tech Stack:** TypeScript, zod/mini contracts, event-sourced core, SQLite migrations, Claude Agent
SDK 0.3.337, React web client, vitest.

**Spec:** `docs/superpowers/specs/2026-12-10-local-mcp-servers-design.md`

## Global Constraints

- Read-only: CodeForge never writes either file.
- Sources: Claude Code = top-level `mcpServers` of `<user home>/.claude.json` (the machine user's
  home, not an account's `homeDir`); Claude desktop = `mcpServers` of `claude_desktop_config.json` in
  macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux `~/.config/Claude/`.
- Off until turned on: `localMcpOn` defaults to `[]`.
- No command, argument, URL, `env` or header leaves the server: not in events, views, logs or errors.
- A desktop server whose name Claude Code already uses gets `_desktop` appended; a name equal to
  `codeforge` (CodeForge's own server) is dropped. Names ≤ 200 characters; at most 100 servers.
- `instance.setLocalMcp` is admin-only and Claude-only (`local_mcp_unsupported` otherwise).
- Files are read at server start and at each Claude session start.
- UI text only in `web/src/i18n/en.ts` and `es.ts`; no new CSS (the CSS budget is full).
- Records: decision **280**, migration **25**.

## Review Focus

1. A file that is missing, empty or not JSON, or a server entry with neither `command` nor `url`:
   the rest still load, one warning names the file only.
2. A server removed from a file while turned on: it is not started, not listed, and stays in
   `localMcpOn` (it comes back on if re-added).
3. The same name in both files: both listed, the desktop one as `name_desktop`.
4. A turned-on local server whose program is missing: the session still starts; the row reads failed.
5. Secrets: an `instance.localMcp` event payload, serialized, contains no env value, header, URL
   or command from the fixture.

---

### Task 1: Spike — how the SDK treats servers passed by CodeForge

Throwaway script in the scratchpad (as the connectors spike was), against the real CLI, with a tiny
stdio MCP server (one `ping` tool) written next to it.

- [ ] **Step 1:** Start a session with `settingSources: []` and `mcpServers: { codeforge: <any http
  config>, pingA: <stdio> }`. Read `mcpServerStatus()` at 0, 3 and 10 s. Record `scope`/`source`
      and `status` for `pingA` (expected `dynamic`).
- [ ] **Step 2:** `toggleMcpServer("pingA", false)` then `true`; record each status.
- [ ] **Step 3:** `setMcpServers({ pingB: <stdio> })`; record the result and whether `pingA` and
      `codeforge` are still listed. Then `setMcpServers({})`: is `pingB` removed?
- [ ] **Step 4:** A stdio server with a command that does not exist: does the session still run a
      turn, and what status does it read?
- [ ] **Step 5:** Write the findings at the top of Task 4 in this plan. If Step 3 shows
      `setMcpServers` drops `codeforge`, Task 4's live "on" path resends `codeforge` in every call.

### Task 2: Contracts, core, store and client state

**Files:**

- Modify: `packages/contracts/src/entities.ts`, `commands.ts`, `events.ts`, `errors.ts`
- Modify: `packages/core/src/commands.ts`, `decide/instance.ts`, `decide/index.ts`, `reduce/instances.ts`, `adapter.ts`
- Modify: `packages/server/src/db/migrations.ts`, `db/store.ts`, `providers.ts` (builtin fields), `testing/harness.ts`
- Modify: `packages/client-runtime/src/state.ts`
- Test: `packages/server/src/accounts.test.ts`

**Interfaces:**

- Produces (contracts): `LocalMcpSource = enum("claude-code","claude-desktop")`,
  `LocalMcpServer = { name: ≤200, source: LocalMcpSource, transport: enum("local","remote"),
  status: optional(ConnectorStatus) }`; `InstanceView.localMcp` (default `[]`, ≤100) and
  `InstanceView.localMcpOn: string[]` (default `[]`, ≤100).
- Produces: client command `instance.setLocalMcp { instanceId, name, on: boolean }`, role `admin`;
  events `instance.localMcpChanged { instanceId, servers: LocalMcpServer[] }` and
  `instance.localMcpOnChanged { instanceId, on: string[] }`; error code `local_mcp_unsupported`.
- Produces (core): internal command `instance.localMcp { instanceId, servers }`;
  `LocalMcpConfig = { type: "stdio"; command: string; args?: string[]; env?: Record<string,string> }
  | { type: "http" | "sse"; url: string; headers?: Record<string,string> }`;
  `ProviderAdapter.applyLocalMcp?(on: Record<string, LocalMcpConfig>): Promise<void>`.

- [ ] **Step 1: Write the failing tests** in `accounts.test.ts`, `describe("local MCP servers (decision 280)")`:
  - `"a Claude account starts with no local servers on"`: a new Claude account has `localMcp: []`, `localMcpOn: []`.
  - `"turning a server on and off"`: `setLocalMcp {name:"unityMCP", on:true}` → `localMcpOn` `["unityMCP"]`; same again → no new event; `on:false` → `[]`.
  - `"a Codex account is refused"`: rejected with `local_mcp_unsupported`.
  - `"a reported list is kept sorted and an unchanged one is dropped"`: submit internal `instance.localMcp` with `[{name:"b",…},{name:"a",…}]` → view lists `a, b`; resubmitting gives no event.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/server test -- accounts` — Expected: FAIL (unknown command).
- [ ] **Step 3: Implement**, mirroring `instance.setConnectors` / `instance.connectors` exactly
      (sorted unique names, ≥101 names → `validation_failed`, `accept([])` when unchanged; reducers via
      `updateInstance`; both events in `state.ts`'s instance fall-through). Migration 25 `"local mcp"`
      adds `local_mcp TEXT` and `local_mcp_on TEXT`; `store.ts` maps them as JSON with `[]` defaults.
      Add the two empty fields wherever an `InstanceView` is built by hand (the typecheck lists them).
- [ ] **Step 4: Run** the same test, then `pnpm typecheck` — Expected: PASS, clean.
- [ ] **Step 5: Commit** "Accounts store the local MCP servers they can use and which are on".

### Task 3: Reading the two files

**Files:**

- Create: `packages/server/src/mcp/localServers.ts`, `packages/server/src/mcp/localServers.test.ts`

**Interfaces:**

- Consumes: `LocalMcpConfig` (core), `LocalMcpSource` (contracts).
- Produces: `interface LocalMcpEntry { name: string; source: LocalMcpSource; transport: "local" | "remote"; config: LocalMcpConfig }`;
  `localMcpFiles(home: string, platform: NodeJS.Platform, appData: string | undefined): { source: LocalMcpSource; file: string }[]`;
  `readLocalMcp(options: { files: { source; file }[]; readFile(file: string): string | null; logger: Logger }): LocalMcpEntry[]`
  (`readFile` returns `null` for a missing file).

- [ ] **Step 1: Write the failing tests:**
  - `"finds both files on each platform"`: darwin → `<home>/.claude.json` and `<home>/Library/Application Support/Claude/claude_desktop_config.json`; win32 with appData `C:\A` → `C:\A\Claude\claude_desktop_config.json`; linux → `<home>/.config/Claude/claude_desktop_config.json`.
  - `"reads stdio, http and sse servers"`: a stdio entry without `type` reads as stdio/local; `type:"http"` and `"sse"` read as remote with headers kept in `config`.
  - `"the desktop copy of a taken name is renamed"`: `scialign` in both → `scialign` (claude-code) and `scialign_desktop` (claude-desktop).
  - `"drops what cannot run"`: entries with neither `command` nor `url`, non-string `command`, the name `codeforge`, names over 200 characters; the 101st server.
  - `"a missing or broken file gives nothing and one warning"`: missing → `[]`, no warning; `"{"` → `[]`, one `logger.warn` whose fields hold the file path only.
  - `"lists servers by name"`: entries come back sorted by name.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/server test -- localServers` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** with `JSON.parse` in a try, `path.join`/`path.win32.join` by platform; drop non-string `args` items and non-string `env`/`headers` values.
- [ ] **Step 4: Run** the tests — Expected: PASS.
- [ ] **Step 5: Commit** "The server reads the MCP servers Claude Code and the Claude desktop app use".

### Task 4: The Claude adapter starts, switches and reports them

**Task 1 findings (2026-12-10, SDK 0.3.337, live CLI):**

- Servers passed in `mcpServers` list with `scope: "dynamic"`; a stdio one reads `connected` on
  the first status call (no delay, unlike connectors).
- `toggleMcpServer(name, false)` gives `disabled`; `true` gives `connected` again.
- `setMcpServers({ pingB })` returns `{added:["pingB"]}`; `codeforge` and the start-time servers
  stay listed. `setMcpServers({})` removes only `pingB`. A server added this way toggles too.
- A stdio server whose program does not exist reads `failed`; the session keeps running.
- So the live "on" path sends only `addedLocal`; `codeforge` need not be resent.

**Files:**

- Modify: `packages/providers-claude/src/adapter.ts`, `packages/providers-claude/src/connectors.ts`
- Test: `packages/providers-claude/src/adapter.test.ts`, `connectors.test.ts`

**Interfaces:**

- Consumes: `LocalMcpConfig`, `applyLocalMcp` (Task 2).
- Produces on `ClaudeHost`: `localMcp?(): Record<string, LocalMcpConfig>` (the account's on servers, full config, called at each session start) and `reportLocalMcp?(list: { name: string; status: ConnectorStatus }[]): void`.
- Produces in `connectors.ts`: `localStatusFrom(status: readonly ServerStatus[], names: ReadonlySet<string>): { name; status }[]` (only the given names, unknown status → failed, sorted); `watchConnectors` gains `localNames(): ReadonlySet<string>` and `reportLocal?(list)`.

- [ ] **Step 1: Write the failing tests:**
  - `"a session starts with the account's on local servers"`: host `localMcp` returns `{ unityMCP: stdio }`; the query options' `mcpServers` hold `codeforge` and `unityMCP`; `allowedTools` still names only CodeForge's tools.
  - `"no local servers leaves the options as before"`: `localMcp` returns `{}` → `mcpServers` has only `codeforge` (or is absent without a tool server).
  - `"turning one off in an open session"`: `applyLocalMcp({})` after starting with `unityMCP` → `toggleMcpServer("unityMCP", false)`.
  - `"turning on one the session started with"`: off then `applyLocalMcp({unityMCP})` → `toggleMcpServer("unityMCP", true)`.
  - `"turning on one the session did not start with"`: `applyLocalMcp({godot})` → `setMcpServers` called with `godot` (plus `codeforge` if Task 1 says so); a later `applyLocalMcp({})` → `toggleMcpServer("godot", false)`.
  - `"local and connector switches run one at a time"`: a connector switch and a local switch issued together complete in order (shared `switching` chain).
  - `"local servers' state is reported"` (connectors.test): status list with `unityMCP` scope `dynamic` connected and a claudeai connector → `reportLocal` gets only `unityMCP`; reported even while all connectors are off.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/providers-claude test` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** Per session: `startedLocal = new Set(Object.keys(host.localMcp?.() ?? {}))`, `appliedLocal` = that record, `addedLocal: Record<string, LocalMcpConfig> = {}`. The live switch diffs `appliedLocal` against the new record: off → `toggleMcpServer(name, false)`; on and (in `startedLocal` or `addedLocal`) → `toggleMcpServer(name, true)`; on and new → `addedLocal[name] = config`, `setMcpServers(addedLocal)`. A failure logs `"local MCP servers not switched in an open session"` with the error message only. The adapter-level `liveLocal` set and `applyLocalMcp` mirror `liveConnectors` / `applyConnectors`; `forget()` removes it. The watcher's `allOff` skip applies to connectors only.
- [ ] **Step 4: Run** the package tests, `pnpm typecheck`, `pnpm knip` — Expected: PASS, clean.
- [ ] **Step 5: Commit** "Claude sessions start with an account's local MCP servers and switch them live".

### Task 5: Server wiring

**Files:**

- Modify: `packages/server/src/providers.ts`, `packages/server/src/app.ts`
- Test: `packages/server/src/accounts.test.ts` (or `providers.test.ts` if it builds the registry)

**Interfaces:**

- Consumes: `readLocalMcp`, `localMcpFiles` (Task 3); `ClaudeHost.localMcp`/`reportLocalMcp` (Task 4).
- Produces: `ProviderRegistry.localMcpChanged(id: InstanceId): Promise<void>`; `deps.localMcp?: () => LocalMcpEntry[]` (the reader, injected; tests pass a fixed list, `main.ts` passes the real files, replay-only runs pass none).

- [ ] **Step 1: Write the failing tests:**
  - `"every Claude account lists the machine's servers without secrets"`: with an injected reader returning a stdio entry (env `TOKEN=s3cret`) and an http entry (header `Authorization: Bearer s3cret`, url `https://x.test/mcp`), after startup each Claude account's `localMcp` lists both by name, source and transport, with no status; `JSON.stringify` of every stored event contains none of `s3cret`, `https://x.test`, or the stdio command.
  - `"a Codex account gets no list"`.
  - `"the host hands a session only the on servers, with their full config"`: `setLocalMcp on` for one → the Claude host's `localMcp()` returns exactly that entry's `config`.
  - `"a reported state shows on the row"`: host `reportLocalMcp([{name, status:"failed"}])` → that row's `status` is `failed`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** The registry holds the latest entries; it rereads at `attach` and in the host's `localMcp()` (each session start), and after either read submits `instance.localMcp` for each Claude account (rows = entries + that account's last reported status by name; the decider drops unchanged lists). `localMcp()` returns `{ [name]: config }` for the account's `localMcpOn` names present in the entries. `localMcpChanged(id)` calls the cached adapter's `applyLocalMcp` with the same record. In `app.ts`, `instance.localMcpOnChanged` calls `providers.localMcpChanged(instanceId)` with a `.catch` that logs a warning, like connectors. Wire the real reader where `app.ts` builds the registry (line ~182), passed in from `main.ts`, with `os.homedir()`, `process.platform`, `process.env.APPDATA` and a `readFileSync` that returns `null` on `ENOENT`.
- [ ] **Step 4: Run** server tests and `pnpm typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** "Claude accounts list this computer's MCP servers and switch them".

### Task 6: Account dialog section and the MCP module

**Files:**

- Create: `packages/web/src/components/settings/localMcp.ts`, `localMcp.test.ts`, `AccountLocalMcp.tsx`
- Modify: `packages/web/src/components/settings/AccountDialog.tsx`, `packages/web/src/components/workspace/mcp.ts` (+ its test), `McpPanel.tsx`, `packages/web/src/i18n/en.ts`, `es.ts`

**Interfaces:**

- Consumes: `InstanceView.localMcp`, `localMcpOn`, command `instance.setLocalMcp`.
- Produces: `localMcpRows(instance): { name; source; transport; on: boolean; state: "connected" | "needs-auth" | "pending" | "failed" | "off" }[]` — off when not in `localMcpOn`; on with no status or `disabled` → `pending`; else the status; sorted by name. `McpServer.source` gains `"local"`.

- [ ] **Step 1: Write the failing tests:**
  - `localMcp.test.ts`: `"off until turned on"`, `"an on server without a state reads as connecting"`, `"an on server shows its reported state"`.
  - `mcp.test.ts`: `"lists the account's on local servers after its connectors"`: an on `unityMCP` row has source `local`; an off one is not listed unless its calls name it.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/web test -- localMcp mcp` — Expected: FAIL.
- [ ] **Step 3: Implement.** `AccountLocalMcp` copies `AccountConnectors`' markup and classes (no "all" button): heading `localMcp.title` ("MCP servers on this computer"), hint `localMcp.hint` (off until turned on; tools ask before they run; edits to the files show from the next thread), empty text `localMcp.empty`, per row a checkbox (`localMcp.switch {server}`, disabled without admin), the name, a chip for the source (`localMcp.source.claude-code` "Claude Code" / `claude-desktop` "Claude desktop"), `localMcp.transport.local|remote`, and the state chip reusing `connectors.state.*`. Errors through `errorText`; add `error.local_mcp_unsupported`. Render it under `AccountConnectors` for `kind === "claude"`. In `mcp.ts`, add the on rows after connectors with source `"local"`; `McpPanel`'s badge for `local` is `MCP`. Spanish for every key.
- [ ] **Step 4: Run** `pnpm verify`, `pnpm --filter @codeforge/web build`, `pnpm budgets:web` — Expected: all pass; CSS unchanged by this task.
- [ ] **Step 5: Commit** "The account dialog lists this computer's MCP servers with a switch for each".

### Task 7: Records

- [ ] **Step 1:** `notes/decisions.md` decision 280 (sources, off-until-on, renaming, secrets kept server-side, Task 1 findings, rulings); `docs/rules-checklist.md` rows for Tasks 2–6's rules → tests; `docs/security-checklist.md` row: admin-only switch runs a program on the server machine, secrets never leave the server; CLAUDE.md "Where things stand" bullet; `TODO.md` ticked item under Tools (stage only that hunk if the user's own edits are still unstaged).
- [ ] **Step 2: Run** `pnpm verify` — Expected: pass (except the user's own unstaged files, if any, named in the report).
- [ ] **Step 3: Commit** "Local MCP servers: decisions, checklists and TODO".
