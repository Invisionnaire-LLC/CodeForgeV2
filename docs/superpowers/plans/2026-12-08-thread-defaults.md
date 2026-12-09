# Defaults for New Threads Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the user does not want subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** New threads start on a default model, permission mode and folder, set server-wide with a per-project override, with a fallback model when the default's account is out of usage.

**Architecture:** The resolution is a pure function in core (`resolveNewThread`) called by `decideThreadCreate`, fed by a `threadDefaults` value the engine puts in `DecideContext` from server settings. Projects get a `thread_defaults` JSON column. The web client gets a Threads settings page and a Project settings dialog that share one model picker.

**Tech Stack:** TypeScript, zod contracts, node:sqlite, vitest, React + TanStack Router.

**Spec:** `docs/superpowers/specs/2026-12-08-thread-defaults-design.md`

## Global Constraints

- User-facing text only in `packages/web/src/i18n/en.ts` and `es.ts`, through `t("key")`.
- Core is pure: no I/O in deciders or reducers. Every event type needs a reducer and handling in `client-runtime/src/state.ts`.
- Schema change is migration 22; never edit 1–21.
- New buttons register an action in `web/src/commands/registry.ts` (S71).
- `pnpm verify`, then `pnpm --filter @codeforge/web build` and `pnpm budgets:web`, pass.
- With nothing set, a new thread is created exactly as before.

## Review Focus

- A default whose account was removed or disabled: the thread falls through to the next candidate, never rejects.
- A default model the account's catalog no longer lists: the provider default is used.
- A device whose mode ceiling is below the default mode: the thread is created at the ceiling.
- A worktree default on a non-git project: the thread works in the project folder.
- The fallback's own account also out of usage: the default is kept (the run will report the limit as today).

---

### Task 1: Contracts

**Files:**

- Modify: `packages/contracts/src/settings.ts`, `entities.ts` (ProjectView), `commands.ts` (ThreadCreate, new ProjectSetThreadDefaults, scope map), `events.ts` (new event, nullable worktree)

**Produces:**

- `ModelDefault = z.object({ instanceId: InstanceId, model: string|null, effort: string|null })`
- `StartIn = z.enum(["project", "worktree"])`
- `EnvironmentSettings` keys: `newThreadModel: ModelDefault.nullable().default(null)`, `fallbackModel: ModelDefault.nullable().default(null)`, `newThreadRuntimeMode: RuntimeMode.default("supervised")`, `newThreadStartIn: StartIn.default("project")`
- `ProjectThreadDefaults = z.object({ model, effort: string|null, runtimeMode: RuntimeMode|null, startIn: StartIn|null })`; `ProjectView.threadDefaults: ProjectThreadDefaults.nullable().default(null)`
- `thread.create` payload adds `openInstanceId?: InstanceId`, `modeCeiling?: RuntimeMode`
- Command `project.setThreadDefaults` `{ projectId, instanceId: InstanceId|null, threadDefaults: ProjectThreadDefaults }`, scope `admin`
- Event `project.threadDefaultsChanged` `{ projectId, instanceId, threadDefaults }`
- `thread.worktreeUpdated.worktree` becomes nullable (null = works in the project folder)

- [ ] Add the schemas; `pnpm --filter @codeforge/contracts typecheck` passes.

### Task 2: Core resolution

**Files:**

- Create: `packages/core/src/decide/newThread.ts`, `packages/core/src/decide/newThread.test.ts`
- Modify: `packages/core/src/commands.ts` (DecideContext, InstanceLookup), `decide/thread.ts`, `decide/schedule.ts`, `engine.ts`

**Produces:**

- `interface ThreadDefaults { model: ModelDefault|null; fallback: ModelDefault|null; runtimeMode: RuntimeMode; startIn: StartIn }`, `NO_THREAD_DEFAULTS`
- `DecideContext.threadDefaults: ThreadDefaults`; `EngineDeps.threadDefaults?: () => ThreadDefaults`
- `InstanceLookup.get()` adds `models?: readonly string[]` (undefined = unknown catalog) and `limits?: readonly { exceeded: boolean; resetAt: number|null }[]`
- `resolveNewThread(input: { payload; project: ProjectRecord; defaults: ThreadDefaults; instances: InstanceLookup; now: number }) → { instanceId; modelSelection; runtimeMode; startIn }`

- [ ] Tests in `newThread.test.ts`: nothing set → hint account, null model, supervised, project; server default used; project default wins over server; explicit instanceId keeps model only on the default's account; default with disabled account falls through to the hint; model missing from catalog dropped; fallback taken when limit exceeded and reset in the future, not when reset passed, not when explicit, not when fallback also limited; runtime mode clamped to `modeCeiling`; project `startIn`/`runtimeMode` override server.
- [ ] Implement; `decideThreadCreate` uses it; worktree binding from `startIn` gets branch `codeforge/<last 8 of thread id>` and job payload `orProjectFolder: true`.
- [ ] Schedules pass `binding: { kind: "project-root" }`.
- [ ] Core tests pass.

### Task 3: Projects and worktrees in core

**Files:** `core/src/decide/project.ts`, `decide/index.ts`, `reduce/projects.ts`, `reduce/threads` (worktree null), `ports.ts` (job payload, `createWorktree` input `baseDir`), `workspaceJobs.ts`, `commands.ts` (worktree.result `{ threadId, projectFolder: true }`), `decide/checkpoint.ts`

- [ ] `decideProjectSetThreadDefaults`: rejects removed project and unknown account; no-op when unchanged.
- [ ] Worktree job: passes `baseDir` from `WorkspaceJobDeps.worktreeBaseDir?.()`; on `not_a_git_repo` with `orProjectFolder`, submits `worktree.result { projectFolder: true }` → `thread.worktreeUpdated { worktree: null }`.

### Task 4: Server

**Files:** `server/src/db/migrations.ts` (22: `ALTER TABLE projects ADD COLUMN thread_defaults TEXT`), `db/store.ts`, `app.ts` (threadDefaults from settings, worktreeBaseDir), `providers.ts` (lookup models/limits), `net/connection.ts` (fill `modeCeiling` on thread.create), `workspace/port.ts` (`<baseDir>/<repo name>/<branch>`), `testing/harness.ts` (option `threadDefaults`, lookup models/limits)

- Test: `server/src/threadDefaults.test.ts`

- [ ] Tests through the harness: server default model/mode applied to `thread.create`; `project.setThreadDefaults` round-trips through the store and overrides; a non-git project with worktree default ends with `worktree: null`; a schedule's thread stays in the project folder.
- [ ] Connection test: a device with ceiling `supervised` creating a thread under a `full-access` default gets `supervised`.

### Task 5: Client runtime

- [ ] `client-runtime/src/state.ts`: `project.threadDefaultsChanged` updates `defaultInstanceId` and `threadDefaults`; `thread.worktreeUpdated` with null clears it. Test in `state.test.ts`.

### Task 6: Web

**Files:**

- Create: `web/src/components/settings/ThreadsPage.tsx`, `web/src/components/ModelDefaultPicker.tsx`, `web/src/components/ProjectSettingsDialog.tsx`, `web/src/serverSettings.ts` (shared settings store hook)
- Modify: `SettingsNav.tsx`, `router.tsx`, `Sidebar.tsx`, `AddProject.tsx`, `GeneralPage.tsx` (use the shared store), `commands/registry.ts`, `i18n/en.ts`, `i18n/es.ts`

- [ ] Threads page: default model, fallback, permission mode, start in, worktree location (admin to change).
- [ ] Project settings dialog from ⋯ menu (replaces "Default account" select), "Use the server's setting" first.
- [ ] Sidebar: send `instanceId` only for explicit picks, else `openInstanceId`; footer "Same as open thread" shows "Default (Account · Model)" when set; "New thread in the project folder" menu item when start-in is worktree.
- [ ] Register `project.settings` action.

### Task 7: Records and checks

- [ ] `notes/decisions.md` (246), `docs/rules-checklist.md` rows, TODO.md order and ticks.
- [ ] `pnpm verify`, web build, `pnpm budgets:web`.
