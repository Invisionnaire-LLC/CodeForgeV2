# 01 — Product and Scope

## What CodeForge is

A fast, minimal desktop and browser GUI for coding agents. It does not contain an AI model. It
controls agent CLIs and SDKs the user already has accounts for ("bring your own subscription"),
and shows their work as a conversation with live diffs, terminals and checkpoints.

## Principles

1. **Execution lives where the files live.** The server owns agent processes, terminals, Git and
   data. A client is a remote control and never substitutes its own filesystem or credentials.
2. **Durable by default.** Closing the window, losing the network or crashing the server must not
   lose a thread or leave a run silently stuck.
3. **Honest capabilities.** If a provider cannot do something (rollback, steer, a permission mode),
   the UI hides or disables it. Never fake it.
4. **Fast.** Long threads, big diffs and many projects must stay smooth. Budgets are in 12.
5. **Small core, features as add-ons.** Core stays small; features are commands plus jobs on top.

## Users

A developer running one to many agent threads across several repositories, often at once, on
Windows, macOS or Linux, sometimes controlling a home machine from a laptop or phone browser.

## v1 scope (must ship)

- Projects: add a directory, list, rename, remove (never deletes files).
- Threads: create, rename, archive/unarchive, delete, search by title, pin, unread markers.
- Runs: send a message with attachments, stream the response, queue a message while busy, steer a
  running turn, interrupt, retry a failed run.
- Asks: approve / deny tool use, answer agent questions, with provider-native options.
- Permission policy per thread (see 03): supervised, auto-edit, full-access — only modes the
  provider truly enforces.
- Interaction mode: normal vs plan, only where the provider produces plans.
- Model and effort selection per thread, from what the provider reports.
- Providers: Claude Code and Codex, multiple instances (accounts) per kind, setup/sign-in flow in
  a terminal tab.
- Timeline: assistant text (markdown), reasoning summaries, command output, file edits, tool
  calls, plans, notices, usage and errors.
- Diff panel for a run and for the whole thread; per-file view.
- Checkpoints: one per completed run; rollback conversation and files together.
- Terminal drawer per thread (real PTY), multiple tabs.
- File tree and file preview for the project; open in the user's editor.
- Git: status, branch name, create worktree for a thread, commit, push, and open a pull request
  for GitHub.
- Command palette and keyboard shortcuts.
- Settings: providers, appearance, keybindings, notifications, data location.
- Themes: light, dark, system; user themes imported from VS Code and Claude Code theme files
  (see 10).
- Project actions: user-defined, sortable one-click commands per project that run in a terminal
  (see 07).
- Context-window indicator per thread, from provider-reported usage (see 05).
- Remote access: pair a browser or second device with a short-lived code; revoke devices.
- Desktop: installers for Windows (first), macOS, Linux; auto-update; tray/notifications.

## Later (not in v1, design must not block)

Generic ACP providers, Tailscale/SSH tunnels, other Git hosts, scheduled tasks, thread forking
across providers, speech input, MCP
tools exposed to agents, additional languages, built-in browser preview.

## Non-goals

No built-in model or API key billing, no cloud sync service, no telemetry that includes
conversation content, no plugin marketplace, no emulating features a provider lacks.

## Success criteria for "v1 done"

A user can run Claude Code and Codex threads on two projects concurrently, kill the server
mid-run and watch both recover, roll one run back and see files and conversation return to the
earlier state, pair a phone browser and answer an approval from it, and install the Windows
app from an installer under the payload size budget in 11.
