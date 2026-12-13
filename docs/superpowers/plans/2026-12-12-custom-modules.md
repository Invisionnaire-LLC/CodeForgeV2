# Custom Modules Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the user does not want subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An agent in any thread can save a board module (an HTML page with a name, icon, size and the data it reads), which appears in the board's module list on every device with no rebuild.

**Architecture:** A module is a server-wide record (event-sourced, like themes and the board) pointing at a page in the existing page store. On the board it is the kind `custom:<id>`; the board rules learn custom sizes through a lookup passed in, so contracts stay pure. The tile shows the page in the same sandboxed frame as `show_page`, and a message bridge lets the page read a fixed list of things through the device's own service calls, plus a small key–value store of its own.

**Tech Stack:** TypeScript, zod/mini (contracts), node:sqlite (server), React + Vitest (web), the loopback MCP tool server.

**Spec:** `docs/superpowers/specs/2026-12-12-custom-modules-design.md`

## Global Constraints

- User-facing text only in `packages/web/src/i18n/en.ts` via `t("key")`, with Spanish in `i18n/es.ts` (same placeholders and plurals).
- Core is pure: deciders and reducers do no I/O. Every new event type needs a reducer and handling in `client-runtime/src/state.ts`; add the `module.` prefix to `isShellEvent` (`server/src/net/connection.ts`).
- Schema changes are a new migration (version 30) in `server/src/db/migrations.ts`; never edit 29 or earlier.
- New buttons register the same action in `web/src/commands/registry.ts` with `useAction`.
- Page HTML at most 384 KB (`PAGE_LIMIT`); module name at most 60 characters; at most 50 modules; a module's own data at most 256 KB.
- The page frame stays `sandbox="allow-scripts"` under `PAGE_CSP` (`connect-src 'none'`).
- `pnpm verify` passes after every task; web tasks also `pnpm --filter @codeforge/web build` and `pnpm budgets:web`.
- Commit after each task. Do not push (the user pushes).

## Review Focus

1. **A board saved with a module that was since deleted, or that this client has not heard of yet** (another device just made it): the board must still show, with that tile reading "not available", never falling back to the default board. Test in Task 6 (`boardOf` keeps a known custom kind; drops an unknown one without resetting the board).
2. **A page posting junk or hostile messages** (wrong shape, huge params, a read it did not list, a message from another frame): ignored or refused, never a crash or a service call. Test in Task 7 (`moduleRequest`, `serviceFor`).
3. **A read-only paired device**: it can show a module and read its data, but `module.data.set`, rename and delete are refused by scope. Test in Task 3 (scopes table) and Task 2 (`module.remove` scope).
4. **The agent saving a module with a bad size, an unknown id, an icon not in the list, or empty HTML**: a clear tool error the agent can read, nothing saved. Test in Task 4.
5. **The page sweep** removing a module's page because no thread item names it: module pages are kept. Test in Task 2.

---

### Task 1: Board rules know custom modules (contracts)

**Files:**

- Create: `packages/contracts/src/modules.ts`
- Modify: `packages/contracts/src/board.ts`, `packages/contracts/src/ids.ts`, `packages/contracts/src/index.ts` (exports)
- Test: `packages/contracts/src/contracts.test.ts`

**Interfaces:**

- Produces (in `ids.ts`): `idPrefixes.module = "mod"`, `CustomModuleId = prefixedId("mod", "CustomModuleId")`.
- Produces (in `modules.ts`):
  - `MODULE_ICONS = ["box", "chart", "list", "notes", "timer", "calendar", "pull-request", "gauge", "star", "zap", "globe", "table"] as const`; `ModuleIconName = z.enum(MODULE_ICONS)`.
  - `MODULE_READS = ["thread", "changes", "files", "file", "pullRequest", "usage"] as const`; `ModuleRead = z.enum(MODULE_READS)`.
  - `CustomModuleView = z.object({ id: CustomModuleId, name: string 1–60 trimmed, icon: ModuleIconName, size: Size, min: Size, page: string /^[0-9a-f]{64}$/, reads: array of ModuleRead (max 6, unique), threadId: nullable(ThreadId), createdAt: number, updatedAt: number })`, where `Size = { w: int 1–12, h: int 1–12 }`.
  - `MAX_MODULES = 50`, `MODULE_DEFAULT_SIZE = { w: 3, h: 6 }`, `MODULE_DEFAULT_MIN = { w: 2, h: 2 }`, `MODULE_DATA_LIMIT = 256 * 1024`.
  - `type CustomKind = \`custom:${string}\``; `customKind(id: CustomModuleId): CustomKind`; `customIdOf(kind: string): CustomModuleId | null`.
- Produces (in `board.ts`):
  - `interface ModuleSpec { min: Size; size: Size; repeatable: boolean }`; `type SpecOf = (kind: string) => ModuleSpec | null`.
  - `coreSpecOf: SpecOf` (MODULE_SPECS for core kinds, null otherwise); `specsWith(modules: readonly CustomModuleView[]): SpecOf` (core first, then `custom:<id>` → `{ min, size, repeatable: false }`).
  - `boardProblem(board: Board, specOf: SpecOf = coreSpecOf): string | null` — the unknown-kind check and the repeat check use `specOf`.
  - `tileMinimum(tile, specOf: SpecOf = coreSpecOf): Size`.
  - `withoutKind(board: Board, kind: string): Board` — drops that module from every tile, drops tiles left empty, keeps `active` on the same module or 0.
  - `type BoardKind = ModuleKind | CustomKind`.

- [ ] **Step 1: Write the failing tests** in `contracts.test.ts`, `describe("custom modules on the board")`:
  - `boardProblem` of a board holding `custom:mod_…` is `Unknown module "custom:mod_…".` with the default `specOf`, and `null` with `specsWith([module])`.
  - `tileMinimum` of a tile holding that module with `min {w:4,h:5}` is `{w:4,h:5}` with `specsWith`.
  - The same custom module twice on a board is refused (`is on the board twice`).
  - `withoutKind` on a tile with tabs `[changes, custom:x]`, active 1, leaves `[changes]` active 0; on a tile holding only `custom:x` removes the tile.
  - `CustomModuleView.safeParse` refuses an icon not in `MODULE_ICONS`, a name of 61 characters, a read not in `MODULE_READS`, and `size.w = 13`.
  - `customIdOf("custom:" + id)` is `id`; `customIdOf("files")` and `customIdOf("custom:nope")` are null.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/contracts test` — expect the new tests to FAIL (missing exports).
- [ ] **Step 3: Implement** the interfaces above. Existing callers keep working through the defaults.
- [ ] **Step 4: Run** `pnpm --filter @codeforge/contracts test` — PASS; `pnpm verify` — PASS.
- [ ] **Step 5: Commit** "Board rules take custom module sizes through a lookup".

### Task 2: Modules on the server: storage, events, commands, sweep

**Files:**

- Modify: `packages/contracts/src/commands.ts` (client commands + scopes), `packages/contracts/src/events.ts`, `packages/contracts/src/streams.ts` (`ShellSnapshot.modules`)
- Modify: `packages/core/src/commands.ts` (internal `module.save`), `packages/core/src/ports.ts`, `packages/core/src/decide/index.ts`, `packages/core/src/decide/board.ts`, `packages/core/src/reduce/index.ts`
- Create: `packages/core/src/decide/module.ts`, `packages/core/src/reduce/modules.ts`
- Modify: `packages/server/src/db/migrations.ts` (version 30), `packages/server/src/db/store.ts`, `packages/server/src/net/connection.ts` (`isShellEvent`), `packages/server/src/pages.ts` (sweep)
- Test: `packages/server/src/customModules.test.ts`, `packages/server/src/pages.test.ts`

**Interfaces:**

- Consumes: Task 1's `CustomModuleView`, `specsWith`, `withoutKind`, `customKind`, `MAX_MODULES`.
- Produces:
  - Client commands: `module.rename { moduleId, name }` (scope `run`), `module.remove { moduleId }` (scope `admin`, it deletes the module's data).
  - Internal command `module.save { threadId: ThreadId; module: CustomModuleView }` (the server built the record; `createdAt` kept from the existing one by the decider).
  - Events: `module.saved { module: CustomModuleView }`, `module.renamed { moduleId, name, at }`, `module.removed { moduleId }`.
  - `ReadModel.customModules(): CustomModuleView[]` (by name), `ReadModel.customModule(id): CustomModuleView | null`.
  - `ProjectionWriter.putCustomModule(m)`, `ProjectionWriter.deleteCustomModule(id)` (also deletes that module's rows in `module_data`).
  - Migration 30: `CREATE TABLE custom_modules (id TEXT PRIMARY KEY, data TEXT NOT NULL); CREATE TABLE module_data (module_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (module_id, key));`
  - `ShellSnapshot.modules: CustomModuleView[]` (`_default([])`).

- [ ] **Step 1: Write the failing tests** in `customModules.test.ts` with `createHarness()`:
  - Submitting internal `module.save` stores the module; `h.engine.read.customModules()` holds it; a second save with the same id changes `page` and `updatedAt` and keeps `createdAt`.
  - A 51st new module is rejected `validation_failed`.
  - `board.set` with the custom module on it is accepted once the module exists, and rejected `validation_failed` before.
  - `module.remove` emits `module.removed` and a `board.changed` whose board no longer holds `custom:<id>`; the module's `module_data` rows are gone.
  - `module.remove` and `module.rename` of an unknown id are `not_found`; `commandScopes["module.remove"]` is `admin`, `["module.rename"]` is `run`.
  - The shell snapshot carries `modules`.
  - In `pages.test.ts`: `sweep()` keeps a day-old page that only a `custom_modules` row names.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/server test customModules pages` — FAIL.
- [ ] **Step 3: Implement.** `decideBoardSet` passes `specsWith(read.customModules())` to `boardProblem`. `decideModuleRemove` accepts `[module.removed]` plus `board.changed` with `withoutKind(board, customKind(id))` when the saved board holds it. Reducers in `reduce/modules.ts`. `isShellEvent` gains `e.type.startsWith("module.")`. The sweep adds every `page` from `SELECT data FROM custom_modules` to the kept set.
- [ ] **Step 4: Run** the tests — PASS; `pnpm verify` — PASS.
- [ ] **Step 5: Commit** "Custom modules are kept by the server, and deleting one takes it off the board".

### Task 3: A module's own data (service)

**Files:**

- Modify: `packages/contracts/src/services.ts` (params, results, `serviceScopes`), `packages/server/src/services/index.ts`, `packages/server/src/db/store.ts`
- Test: `packages/server/src/customModules.test.ts`

**Interfaces:**

- Consumes: Task 2's `module_data` table and `ReadModel.customModule`.
- Produces:
  - `module.data.get { moduleId }` → `{ data: Record<string, string> }`, scope `read`.
  - `module.data.set { moduleId, key: string 1–100, value: nullable(string) }` → `{ ok: true }`, scope `run`; `null` deletes the key.
  - Store: `moduleData(id): Record<string, string>`, `setModuleData(id, key, value: string | null): void`.

- [ ] **Step 1: Write the failing tests:** set then get round-trips; `null` deletes; an unknown module is `not_found`; a set that would take the module's total (sum of key and value bytes) past `MODULE_DATA_LIMIT` is refused `validation_failed` and changes nothing; `serviceScopes["module.data.set"]` is `run` and `["module.data.get"]` is `read`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement** the two methods; the data is not event-sourced (last write wins, like the board), written straight to `module_data`.
- [ ] **Step 4: Run** — PASS; `pnpm verify` — PASS.
- [ ] **Step 5: Commit** "A custom module keeps a small store of its own data".

### Task 4: The agent's tools: `save_module` and `get_module`

**Files:**

- Modify: `packages/server/src/agentTools.ts` (`TOOLS`, handlers, deps), `packages/server/src/app.ts` (wiring), `notes/budgets.md`
- Create: `packages/server/src/moduleGuide.ts`
- Modify: `packages/e2e/src/fixtures/fake-acp-agent.mjs`, `packages/e2e/src/acp.test.ts`
- Test: `packages/server/src/agentTools.test.ts`

**Interfaces:**

- Consumes: `Pages.save`, internal `module.save`, `ReadModel.customModules/customModule`, `MODULE_ICONS`, `MODULE_READS`, defaults from Task 1.
- Produces:
  - Tool `save_module`, input `{ name: string, html: string, id?: string, icon?: string, w?: integer, h?: integer, reads?: string[] }` (required `name`, `html`). Description, one line: `"Save a board module (an HTML page) the user can place on their board; call get_module first for how to write one."` Result text: `Saved module <id>. It is in the board's module list.`
  - Tool `get_module`, input `{ id?: string }`. With `id`: the module's record as JSON and its HTML. Without: `MODULE_GUIDE` followed by the list (id, name, icon, reads).
  - `MODULE_GUIDE` (in `moduleGuide.ts`): how a module fills its tile (no vh, 100% height), the theme variables (as `show_page`), the `codeforge` API from Task 7 with one example per read and for data, `MODULE_ICONS`, `MODULE_READS`, sizes in cells of a 12 × 12 board, default 3 × 6.
  - `AgentToolsDeps` gains `modules(): CustomModuleView[]` and `module(id): CustomModuleView | null` and `pages: Pick<Pages, "save" | "read">` (add `read(page): Promise<string | null>` to `Pages`).
- Rules: `icon` defaults to `box`, `reads` to none; when `id` is given, omitted fields keep the saved module's values; `w`/`h` default to `MODULE_DEFAULT_SIZE`; `min` is `MODULE_DEFAULT_MIN` clamped to the size; an unknown `id`, an icon or read not in the lists, a size past the grid, or empty HTML is a tool error naming the problem; unknown icon is an error, not a fallback, so the agent learns the list.

- [ ] **Step 1: Write the failing tests** in `agentTools.test.ts`:
  - `save_module` with `name`, `html` stores a module with the default size and icon `box`, and `tools/call` text contains its id; calling it again with that `id` updates the page.
  - Errors (each `isError: true`, nothing saved): `icon: "nope"`, `reads: ["secrets"]`, `w: 13`, `id: "mod_unknown"`, `html: ""`.
  - `get_module` with no id returns text containing `codeforge.read` and the saved module's name; with the id it returns the HTML.
  - Budget test: raise the ceiling from 1536 to 2048 with a comment naming this design; the test passes at the new size.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/server test agentTools` — FAIL.
- [ ] **Step 3: Implement** the tools; record the new ceiling and why in `notes/budgets.md`.
- [ ] **Step 4: E2E.** The fake ACP agent, after its `show_page` call, calls `save_module` with a small page; `acp.test.ts` asserts the shell snapshot then lists a module with that name. Run `pnpm --filter @codeforge/e2e test acp` — PASS.
- [ ] **Step 5: Run** `pnpm verify` — PASS. Commit "Agents save board modules with save_module".

### Task 5: Clients learn of modules

**Files:**

- Modify: `packages/client-runtime/src/state.ts`
- Test: `packages/client-runtime/src/state.test.ts`

**Interfaces:**

- Consumes: Task 2's events and `ShellSnapshot.modules`.
- Produces: `ShellState.modules: readonly CustomModuleView[]` sorted by name; handled events `module.saved` (insert or replace), `module.renamed`, `module.removed`.

- [ ] **Step 1: Write the failing test:** a snapshot with one module, then `module.saved` (new), `module.renamed`, `module.removed` events give the expected list after each.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/client-runtime test state` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; `pnpm verify` — PASS.
- [ ] **Step 5: Commit** "Clients keep the list of custom modules".

### Task 6: The web board accepts custom modules

**Files:**

- Create: `packages/web/src/board/customModules.ts`
- Modify: `packages/web/src/board/grid.ts`, `useBoard.ts`, `modules.tsx`, `Arrange.tsx` (`useAddable`), `AddMenu.tsx`, `pointer.ts`, `Board.tsx` (types `ModuleKind` → `BoardKind`, `MODULE_SPECS[kind]` → `specOf(kind)`)
- Test: `packages/web/src/board/grid.test.ts`

**Interfaces:**

- Consumes: Task 1's `SpecOf`, `specsWith`, `BoardKind`, `customIdOf`; Task 5's `ShellState.modules`.
- Produces (in `customModules.ts`, the one place the web board learns of custom modules):
  - `setCustomModules(list: readonly CustomModuleView[]): void` — no-op for the same array; otherwise stores it, rebuilds the `SpecOf`, and clears `grid.ts`'s `resolved` cache (export `forgetResolved()` from grid.ts for this).
  - `specOf(kind: string): ModuleSpec | null`; `customModuleOf(kind: string): CustomModuleView | null`; `customModules(): readonly CustomModuleView[]`.
  - `useBoard` calls `setCustomModules(useShell((s) => s.modules))` before `boardOf`.
- `grid.ts`: `known()` keeps a module when `specOf(kind)` is not null (today: `isModuleKind`); every `boardProblem`/`tileMinimum`/`MODULE_SPECS` use goes through `specOf`.
- `modules.tsx`: `moduleTitle(kind)` returns the custom module's name; `ModuleIcon` maps `ModuleIconName` to a Lucide icon (`MODULE_ICON_COMPONENTS: Record<ModuleIconName, LucideIcon>`), with a small "yours" mark (`aria-label` from `t("module.yours")`) for custom kinds; `ModuleBody` renders `<ModuleFrame module={…} ctx={…} />` (Task 7) for a known custom kind, the existing "not available" line otherwise.
- `useAddable(board)` returns `BoardKind[]`: the core ones as today, then each custom module not on the board, by name.

- [ ] **Step 1: Write the failing tests** in `grid.test.ts` (call `setCustomModules([m])` in `beforeEach`, `setCustomModules([])` after):
  - `boardOf` of a saved board holding `custom:<m.id>` keeps that tile.
  - `boardOf` of a saved board holding a custom kind not in the list drops only that tile, keeping the rest of the layout (not `DEFAULT_BOARD`).
  - `addModule(board, customKind(m.id), ids)` places it at `m.size`.
  - After `setCustomModules([])`, the same saved board resolves without the tile (the cache was cleared).
- [ ] **Step 2: Run** `pnpm --filter @codeforge/web test grid` — FAIL.
- [ ] **Step 3: Implement.** Until Task 7 lands, `ModuleBody` may render the "not available" line for custom kinds.
- [ ] **Step 4: Run** — PASS; `pnpm verify`, web build, `pnpm budgets:web` — PASS.
- [ ] **Step 5: Commit** "The board takes custom modules from the server's list".

### Task 7: The module frame and its door to the app

**Files:**

- Modify: `packages/server/src/pages.ts` (page-side API script in `pageDocument`)
- Create: `packages/web/src/board/moduleBridge.ts`, `packages/web/src/board/ModuleFrame.tsx`, `packages/web/src/components/usePageTheme.ts`
- Modify: `packages/web/src/components/PageFrame.tsx` (use `usePageTheme`), `packages/web/src/board/modules.tsx`
- Test: `packages/web/src/board/moduleBridge.test.ts`, `packages/server/src/pages.test.ts`

**Message shapes** (both sides; all carry `codeforgePage: 1`):

- Page → app: `{ type: "request", id: number, op: "read" | "data.get" | "data.set" | "watch", name?: string, params?: object, key?: string, value?: string | null }`.
- App → page: `{ type: "reply", id: number, ok: boolean, value?: unknown, error?: string }` and `{ type: "update", name: string, value: unknown }`.

**Interfaces:**

- Page side (string in `pages.ts`, added to every page; harmless for `show_page`, where nothing answers): `window.codeforge = { read(name, params?) → Promise, on(name, fn) (sends op "watch"), data: { get(key?) → Promise, set(key, value) → Promise } }`; a request with no reply in 10 s rejects with `"No answer from CodeForge."`.
- `moduleBridge.ts` (pure):
  - `moduleRequest(data: unknown): ModuleRequest | null` — null for anything not matching the shape, `params` over 4 KB as JSON, or `value` over 64 KB.
  - `serviceFor(req: ModuleRequest, module: CustomModuleView, threadId: ThreadId): { method: string; params: unknown } | { refuse: string }` — `read` names map: `changes` → `git.status`, `files` → `files.list { dir }`, `file` → `files.read { path }`, `pullRequest` → `git.pullRequestStatus`, `usage` → `usage.summary { days: 1 }`, all with `threadId`; `data.get` / `data.set` → `module.data.get` / `.set` with `moduleId`. A read not in `module.reads` is `{ refuse: "This module did not ask to read <name>." }`. `thread` is answered by the frame, not a service.
  - `threadSnapshot(thread: ThreadView): object` — title, status, model, account, cost and tokens, latest run's status.
- `ModuleFrame.tsx`: `{ module: CustomModuleView; ctx: ModuleContext }`. Asks `page.url` keyed by `module.page` (a new page reloads the frame), fills the tile (`h-full w-full`, ignores `size` messages), uses `usePageTheme(frameRef, url)`. On `message` from its own frame only: `moduleRequest` → `serviceFor` → `client.call` → reply; service errors reply `ok: false` with the error text. Keeps a set of watched names; sends `update` for `thread` when `threadSnapshot(ctx.thread)` changes (only if `thread` is in `reads`).
- `usePageTheme(frame: RefObject<HTMLIFrameElement | null>, url: string | null)` — the theme effect now in `PageFrame`, moved unchanged.

- [ ] **Step 1: Write the failing tests** in `moduleBridge.test.ts`:
  - `moduleRequest` returns null for: no `codeforgePage` mark, unknown `op`, non-number `id`, 5 KB params, 65 KB value.
  - `serviceFor` maps each read to its method with `threadId`; refuses a read not in `reads`; maps `data.set` to `module.data.set` with `moduleId`, `key`, `value`.
  - In `pages.test.ts`: the served document contains `window.codeforge` and still sends `content-security-policy` with `connect-src 'none'`.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/web test moduleBridge` and server `pages` — FAIL.
- [ ] **Step 3: Implement.** Wire `ModuleBody` to `ModuleFrame`.
- [ ] **Step 4: Run** — PASS; `pnpm verify`, web build, `pnpm budgets:web` — PASS.
- [ ] **Step 5: By hand, once** (a frame's behaviour tests cannot show): dev server (`packages/server/src/main.ts serve`, port 4319), the fake ACP agent or a real one saves a module that calls `codeforge.read("thread")` and keeps a note with `codeforge.data`; put it on the board, check it shows the thread title in the theme's colours and the note survives a reload.
- [ ] **Step 6: Commit** "A custom module shows in its tile and reads from the app through one door".

### Task 8: Rename and delete your modules

**Files:**

- Create: `packages/web/src/board/YourModules.tsx`
- Modify: `packages/web/src/board/Arrange.tsx` (a "Your modules" button in the bar), `packages/web/src/commands/registry.ts` (`"board.yourModules": { label: "action.yourModules", shortcut: null }`), `packages/web/src/i18n/en.ts`, `es.ts`

**Interfaces:**

- Consumes: `module.rename`, `module.remove` (Task 2), `customModules()` (Task 6).
- Produces: a popover listing each module (icon, name, a rename field, Delete with `window.confirm(t("module.deleteConfirm", { name }))`); empty state `t("module.noneYet")` explaining that an agent makes them. Rename hidden without scope `run`, Delete without `admin` (as `useAddable` checks scopes with `useWhoAmI`).
- i18n keys (en and es): `module.yours`, `action.yourModules`, `module.rename`, `module.delete`, `module.deleteConfirm`, `module.noneYet`, plus any refusal text the frame shows.

- [ ] **Step 1:** Implement; register `board.yourModules` with `useAction` so the palette opens the same popover.
- [ ] **Step 2: Run** `pnpm verify` (boundary check and `pnpm i18n` catch literal text and missing keys), web build, `pnpm budgets:web` — PASS.
- [ ] **Step 3: Commit** "Your modules can be renamed and deleted from Arrange".

### Task 9: Record it

**Files:**

- Modify: `notes/decisions.md` (decision 319), `docs/rules-checklist.md`, `docs/security-checklist.md`, `CLAUDE.md` ("Where things stand"), `TODO.md`

- [ ] **Step 1:** Decision 319: what a custom module is, the `custom:<id>` kind and `specOf`, the door and its reads, the data store, the tools and the budget bump. Deviations from the design: the read list is `thread` (with the latest run) instead of a separate `runs`, and `pullRequest` (the thread's branch) instead of the project's pull requests, because no service lists a project's pull requests today.
- [ ] **Step 2:** Rules checklist rows pointing at the tests from Tasks 1–7; security rows for: a read not in `reads`, a scope beyond the device's, a message from another frame, oversized requests and data, a page trying `fetch` (the CSP test).
- [ ] **Step 3:** One line in CLAUDE.md's "Where things stand"; TODO.md stays as is (the market item is still open).
- [ ] **Step 4: Run** `pnpm verify` — PASS. Commit "Decision 319: custom modules made with an agent".
