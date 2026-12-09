# Defaults for new threads

## Why

Every new thread starts on the provider's default model, Supervised mode and the project
folder, so the user sets the model, effort and mode again on each one. Defaults remove that
step. They are also what the planned onboarding questions will set.

## Goals

- A default model (account, model, effort), permission mode and starting folder for new
  threads, set once for the server, with a per-project override.
- A fallback model that new threads take when the default's account is out of usage.
- The worktree location setting (`worktreeBaseDir`) works.
- Nothing changes until the user sets a default.

Non-goals: a search box over settings, reset buttons on rows, scopes beyond server and project,
per-device defaults (the sidebar footer picker already covers that), schedule-specific
defaults.

## Approaches

- **A. Per account:** each account gets "model for new threads". Never asks a model the account
  can't run, but leaves no place for one app-wide default.
- **B. One default (account + model + effort), like T3 Code.** Picked. Matches T3 Code, whose
  settings this work follows, and works beside the footer picker.
- **C. B with per-project overrides and a fallback.** Asked for ("lets do that also"): this is
  what gets built.

## What the user sees

**Settings → Threads** (new page, admin only to change, like General):

- **Default model:** account, then model, then effort. "None" keeps today's behaviour.
- **Fallback model:** the same three, optional.
- **Permission mode:** Supervised, Auto-edit, Full access. Default Supervised.
- **New threads start in:** Project folder, or a new worktree.
- **Worktree location:** a folder; empty is the `<project>.worktrees` folder beside the project.

**Project settings dialog** (project ⋯ menu → Project settings; replaces the menu's "Default
account" select): default model, permission mode and starting folder, each with "Use the
server's setting" first.

**Sidebar footer picker:** "Same as open thread" reads "Default (Account · Model)" when a server
default is set. Picking a named account there still overrides the account on this device.

**Project ⋯ menu:** when new threads start in a worktree, a "New thread in the project folder"
item is added.

## How a new thread is resolved (server, `decideThreadCreate`)

1. **Account:** an explicit `instanceId` (⋯ → New thread with X, a footer pick, a schedule's
   account) wins. Else the project's default account, then the server's default account, then
   the open thread's account the client passes as a hint (`openInstanceId`), then the server's
   built-in choice. Each candidate is used only when enabled and available.
2. **Model and effort:** the project's default model when the project has a default account,
   else the server's. Used only when its account is the account chosen in 1; otherwise the
   provider's default. A model the account's catalog no longer lists is dropped.
3. **Fallback:** when the account was not picked explicitly, and it has a usage limit that is
   reached and not yet reset, the fallback model is used if its account is usable and not out
   of usage itself.
4. **Permission mode:** project override, else the server's. Clamped to the requesting device's
   mode ceiling (the connection fills `modeCeiling` on `thread.create`).
5. **Starting folder:** an explicit binding wins. Else project override, else the server's.
   "New worktree" makes the branch `codeforge/<last 8 characters of the thread id>`. If the
   project is not a git repository, a defaulted worktree falls back to the project folder;
   an explicitly asked one still fails as today.

Schedules keep the project folder (a worktree per scheduled run would pile up), and take the
model and mode defaults.

## Storage

- Server settings (table `settings`, keys in `EnvironmentSettings`): `newThreadModel`,
  `fallbackModel` (`{ instanceId, model, effort } | null`), `newThreadRuntimeMode`,
  `newThreadStartIn` (`"project" | "worktree"`). `worktreeBaseDir` exists.
- Projects: a new `thread_defaults` JSON column (migration 22): `{ model, effort, runtimeMode,
  startIn }`, each null for "use the server's". The account stays in `default_instance_id`.
  New command `project.setThreadDefaults` sets both; event `project.threadDefaultsChanged`.

## Left to the builder

Labels and hints, the shape of the shared model picker, test cases.
