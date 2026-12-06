# 13 — Milestones

Each milestone ends in something runnable and a demo. Do not start the next until the acceptance
list passes. Dogfood from milestone 2 onward: use CodeForge to build CodeForge as soon as it can
send a message.

## M0 — Foundations (days)
- Repo, workspace, strict TS, lint/format/test tooling, package-boundary checks, CI.
- `contracts` skeleton, id and time utilities, logger, config loader, data-directory resolution
  with a dev/installed separation.
- Spikes recorded in `notes/`: SQLite choice under Electron; PTY library under Electron on
  Windows; Agent SDK and Codex app-server protocol read-through; a Windows installer size
  measurement of a hello-world Electron app plus bundled Node server.
**Accept:** CI green on all three OSes; spike notes exist; the size spike has a number.

## M1 — Walking skeleton
- SQLite + baseline migration; commit function with receipts; deciders/reducers for project,
  thread, run.send; replay provider; session manager; job runner (turn-start only).
- Server with WebSocket; shell and thread streams; minimal web client: add a project, create a
  thread, send a message, watch streamed replay output.
**Accept:** commit/receipt tests pass; two threads stream concurrently; a duplicate command id
has no second effect; the web app shows output without reloading.

## M2 — Real agent: Claude
- Claude adapter: open/resume, streaming input, partial deltas, approvals as Asks, interrupt.
- Timeline renderers for text, commands, file changes, tools; composer with attachments; Asks UI.
- Batch committer; wire projection; first performance budgets numbers.
**Accept:** a real Claude thread edits files in a scratch repo; approvals work from the UI;
interrupt settles cleanly; replay fixtures recorded from this session pass in CI.

## M3 — Durability
- Job runner lanes, retries, retirement; recovery on boot (with crash-loop cap and process
  reaping); session loss handling; queue (including paused queue) and steer (including requeue);
  stop and force stop; liveness watchdog; process-tree containment; guarded commits; settling
  tests across every terminal path.
- Reconnect and resync in client-runtime; history paging; version handshake.
**Accept:** the crash-recovery suite passes (kill server mid-turn, mid-job, mid-checkpoint);
reconnect after sleep resumes; no stuck "running" threads in any test.

## M4 — Workspace
- Git wrapper, file tree/search, diff panel, terminals, worktrees, checkpoints with hidden refs
  and bounded capture, rollback with provider-aware ordering, hook approval, GitHub PR creation.
**Accept:** rollback restores files and conversation; rollback is rejected without file changes
when the provider lacks conversation rollback; PTY works on Windows; paths cannot escape roots.

## M5 — Second provider and instances
- Codex adapter; provider instances (accounts) with separate config homes; setup terminals;
  passive auth checks; default-account picker; model catalog manifest; capabilities-driven UI;
  permission mode mapping; context indicator.
**Accept:** two accounts of the same provider run in parallel without sharing state; unsupported
modes are hidden; a capability toggle off degrades UI without errors.

## M6 — Desktop and remote
- Electron shell, server supervision, single instance, notifications, deep links, secure
  storage, packaging for Windows first; auto-update; pairing flow; scopes enforced; LAN access
  with warnings; device revocation.
**Accept:** installer under the size budget; installed app passes the smoke test; a phone
browser pairs, answers an approval, and a revoked device is cut off immediately.

## M7 — Polish and parity
- Command palette and rebindable shortcuts; themes (and editor-theme import); project actions;
  unread/pin/search; onboarding; accessibility pass; i18n catalog completeness check; macOS and
  Linux builds; security checklist.
**Accept:** daily-driver replacement for the old fork; checklist items all green; performance
budgets enforced in CI.

## M8 — Extensions
Generic ACP adapter, other Git hosts, scheduled tasks, MCP tools exposed to agents, Tailscale/SSH
helpers, more languages, built-in preview. Each as commands + jobs on the existing core.

## Cross-milestone rules

- A milestone is accepted only when its scenarios in 15 pass (and the ones marked real were walked
  by hand with a real provider).

- Update the rule → test checklist (12) as rules are implemented.
- Keep `notes/decisions.md` current; every deviation from this spec is recorded with a reason.
- Never run the dev server against real user data; dev and installed data directories stay
  separate.
- A milestone that cannot hit its acceptance list is a signal to cut scope, not to relax tests.
