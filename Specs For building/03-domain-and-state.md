# 03 — Domain and State

All entities have an id, `createdAt`, `updatedAt`. Deletion of a user-visible entity is a soft
`deletedAt` first; a janitor removes rows later.

## Entities

### Project
Fields: id, name, workspaceRoot (absolute path on the environment), defaultProviderInstance,
defaultModelSelection, icon/color, sortOrder, settings overrides.
Rules: removing a project archives its threads and never touches files. Root must exist when a
run starts; if it vanishes, runs fail with `workspace_missing`, not crash.

### Project action
A saved shell command the user runs with one click (dev server, tests, lint).
Fields: id, scope (global, or a projectId), label, command, icon (from a fixed set: play, test,
lint, configure, build, debug), sortOrder, runOnWorktreeCreate, runOnSettle, stopOnSettle,
background, previewUrl?, openPreviewOnRun.
Rules: a project's list shows global actions first, then its own, each list in its own order. A
project action with the same id as a global one replaces it for that project. When several
actions are marked to run on worktree creation (or on settle), the most specific one wins
(project over global). A third, read-only source is a `codeforge.json` file at the repository
root whose commands appear as rows that follow edits to the file; importing one copies it into a
project action. See 07 for how actions run.

### Thread
Fields: id, projectId, title (user or auto-generated), providerInstanceId, modelSelection
(model id plus option values), runtimeMode, interactionMode, workspaceBinding (project root or a
worktree path and branch), status (derived: idle / running / needs-input / error; see "Derived thread status"), archivedAt,
pinned, unreadCount, lastReadSequence, lastActivityAt, settledState, queuePaused, contextUsage (tokens used, window size,
auto-compaction threshold when the provider reports one).
Rules: provider instance of a thread with history can only change if the provider supports
carrying context; otherwise a new thread is required. Title auto-generation is an async job and
never blocks a run.

### Run
One turn of agent work. Usually a user message starts it, but a provider can also start one
itself: a background task finished, a timer fired, a child agent reported back. These are **wake
runs**, authored by the agent or the system, with no user message.
Fields: id, threadId, ordinal (1,2,3 per thread), author (user / agent / system), userMessageId?,
status, startedAt, endedAt,
failure (code, message, resetAt if usage-limited), usage summary, checkpointState
(none / pending / captured / failed), attempt count, rolledBackAt.
Status machine:

```
queued ─▶ starting ─▶ running ◀─▶ waiting ─▶ completed
                         │                 ├▶ failed
                         │                 └▶ interrupted
                         └───────────────────────▲
```
- `waiting` means blocked on an Ask, **or** provider turn finished but the checkpoint is not yet
  captured. Commands that depend on the workspace state (steer, queue-next, rollback) see
  `waiting` until the checkpoint commits.
- Display duration ends when the **provider turn** ends, not when the checkpoint settles.
- Exactly one run per thread is active; further messages are queued runs.
- Wake runs use the thread's current model and settings. A wake run whose provider turn never
  opens must still settle (bounded wait, then failed). A failed or stopped wake never blocks
  later wakes. While the provider reports pending background work, the thread shows as running.
  Pending provider timers survive a server restart when the provider can resume them.
- Terminal states are final. A retry creates a new attempt on the same run (attempt+1), not a
  new run.
- Rollback does not change a run's status. It sets `rolledBackAt` on every run after the
  rollback point; those runs and their items are hidden from the timeline by default and kept for
  audit. A later run's ordinal continues from the highest ordinal, never reuses one.
- A queued run can be cancelled before it starts (it leaves the queue and is deleted with its
  message, which returns to the composer). A run that has started cannot be un-sent.

### Message
Fields: id, threadId, runId, role (user / assistant / system-notice), text, attachments,
author (user or agent or scheduled), createdAt. Assistant messages are built from items; the
message record is a convenience projection.

### Item
Ordered children of a run (sequence number is stable and monotonic per thread).
Kinds: assistant-text, reasoning-summary, command (with output), file-change (paths, kind, diff
reference), tool-call (name, input summary, result summary), plan (proposed plan card),
subagent (child work with its own nested items), notice (info, warning, error), usage.
Also: compaction (the provider summarised its context; shows before/after size when known).
Fields common to all: id, runId, kind, status (running / done / failed / stopped), startedAt,
endedAt, payload. Streaming items are updated in place; only final or periodic state is
persisted (see 04).
Terminal status rules: items still open when the user stops a run become `stopped`; items open
when the provider errors or the process is lost become `failed`. A partial reply, reasoning
block or plan is never recorded as `done`.

### Ask
An approval or question from the agent that blocks progress.
Fields: id, threadId, runId, subagentItemId?, kind (approval / question / auth), prompt, options
(as provided by the provider, with their native ids passed through unchanged), status (open /
answered / declined / withdrawn / dismissed), answer, declineFeedback?, answeredBy.
Rules:
- Every Ask can be declined, optionally with free-text feedback that is delivered to the agent
  (or subagent) that asked.
- A provider may withdraw an Ask; the card closes and shows "withdrawn".
- An Ask kind the client cannot render is answered to the provider as cancelled, which is
  different from declined, and the user sees a notice.
- Asks raised by a subagent appear in the parent thread labelled with the subagent's name and are
  routed back to that subagent.
- Open Asks are dismissed when their run ends unless the adapter says it retains them.
  Answering is idempotent; two devices answering records the first answer only.
- Nothing ever answers an Ask automatically, including recovery.

### Checkpoint
Fields: id, threadId, runId, scope (project root or each worktree), gitRef name, treeHash,
parent checkpoint, createdAt, status.
See 07 for capture and rollback.

### Provider instance
Fields: id, kind (claude, codex, ...), label, config (binary path, home dir/profile, env
allowlist), authState (unknown / ok / needs-login), lastCatalog (models and options advertised),
enabled. Secrets are references into secure storage, never stored inline.

### Session
Fields: id, instanceId, threadId, status (starting / ready / running / waiting / stopped /
error), startupPhase (optional, from real protocol signals only), pendingBackgroundWork flag,
nativeRefs (provider thread id, provider turn ids) **scoped to this instance and thread**.

### Job
See 04.

### Device (for remote access)
Fields: id, label, tokenHash, scopes, createdAt, lastSeenAt, revokedAt.

## Modes

**Runtime mode (permission policy)** — chosen by the user per thread, enforced by the provider:

| Mode | Meaning |
|---|---|
| supervised | Ask before edits and commands |
| auto-edit | Edits allowed, commands ask |
| full-access | Everything allowed |

An adapter declares which modes it can enforce natively. A stored mode the adapter no longer
offers falls back to supervised. **Never emulate a mode by auto-answering Asks.**

**Interaction mode** — normal or plan. Offered only for providers whose plan output CodeForge can
render as plan items.

## Derived thread status

`needs-input` if an Ask is open or a plan awaits a decision; else `running` if a run is
queued-and-next, starting, running or waiting; `error` if the last run
failed and nothing newer exists; else `idle`. The server computes and persists this; clients never
derive it from timers or local caches ("settled" state for archive/done flows is also
server-owned).

## Unread

Unread is environment-wide, not per device. A thread is unread when something that needs the
user's eyes happened after `lastReadSequence`: a run reached a terminal state or an Ask opened.
Streaming output alone does not make a thread unread. A client marks a thread read
(`thread.markRead`) when the thread is open, visible and its window focused. Marking read is
idempotent and never moves backwards.

## IDs and external references

All provider-native ids are stored as `(instanceId, nativeKind, nativeId)` triples attached to
the app entity that owns them. An app id is always primary. Child-provider turn completions must
never close a parent run.
