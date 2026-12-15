# 14 — Contracts Catalog

The closed vocabulary of the system: every domain command, service call, event, item kind, stream
message, error code, capability and setting that v1 needs. The `contracts` package implements
exactly this list as Zod schemas. Adding an entry is a spec change: record it in
`notes/decisions.md`.

Field lists name what must exist and what it means. Choose the exact spelling (camelCase) and
optionality yourself, then keep it stable. "?" marks an optional field.

## Conventions

- **Ids:** UUIDv7 with a type prefix: `prj_` project, `act_` project action, `thr_` thread,
  `run_` run, `msg_` message, `itm_` item, `ask_` ask, `chk_` checkpoint, `ins_` provider
  instance, `ses_` session, `job_` job, `trm_` terminal, `dev_` device, `att_` attachment,
  `cmd_` command. An id's prefix is validated by its schema, so a thread id can never be passed
  where a run id is expected.
- **Time:** UTC epoch milliseconds, named `…At`.
- **Paths on the wire** are project-relative with forward slashes. Absolute paths appear only in
  admin-scoped payloads (project root, instance home directory) and are shown to the user as-is.
- **Command envelope:** commandId, type, payload, issuedAt (client clock, informational only).
- **Command result:** either accepted (commandId, the sequence of the last event it produced, and
  the ids it created) or rejected (commandId, error). A rejection produces no events.
- **Event envelope:** sequence (global per environment, gap-free), type, schemaVersion,
  occurredAt, commandId? (the command that caused it), projectId?, threadId?, runId?, payload.
- **Service call envelope:** correlationId, method, params; reply is result or error.

## Domain commands

Scope column refers to 08. Every command can also be rejected with `validation_failed`,
`not_found`, `permission_denied` or `internal`; the table lists only the specific ones.

### Project

| Command | Scope | Payload | Specific rejections |
|---|---|---|---|
| project.create | admin | rootPath (absolute), name? (defaults to folder name) | path_not_found, path_not_directory, project_exists |
| project.update | run | projectId, name?, icon?, color?, defaults? (instance, model selection, runtime mode) | |
| project.reorder | run | orderedProjectIds (must be a permutation of current projects) | stale_order |
| project.remove | admin | projectId | |
| projectAction.create | admin | scope (global or projectId), label, command, icon, runOnWorktreeCreate, runOnSettle, stopOnSettle, background, previewUrl?, openPreviewOnRun | |
| projectAction.update | admin | actionId, any of the create fields except scope | |
| projectAction.import | admin | projectId, file command name (copies a `codeforge.json` command into a project action) | not_found |
| projectAction.reorder | run | scope, orderedActionIds | stale_order |
| projectAction.delete | admin | actionId | |

### Thread

| Command | Scope | Payload | Specific rejections |
|---|---|---|---|
| thread.create | run | projectId, instanceId?, modelSelection?, runtimeMode?, interactionMode?, binding (project-root, new-worktree with branchName and baseRef, or existing-worktree with path), title? | instance_disabled, mode_unsupported, worktree_failed |
| thread.rename | run | threadId, title (1–200 chars) | |
| thread.setModel | run | threadId, modelSelection (model id plus option values; "default" is never sent) | model_unknown |
| thread.setInstance | run | threadId, instanceId | capability_unsupported (cannot carry context), thread_busy |
| thread.setRuntimeMode | run | threadId, runtimeMode | mode_unsupported |
| thread.setInteractionMode | run | threadId, interactionMode | mode_unsupported |
| thread.setBinding | run | threadId, binding | thread_busy, binding_locked (thread already has runs) |
| thread.archive / thread.unarchive | run | threadId | |
| thread.pin / thread.unpin | run | threadId | |
| thread.markRead | run | threadId, upToSequence | |
| thread.delete | admin | threadId, removeWorktree?, force? | thread_busy, dirty_worktree (when removing a worktree with changes and not forced) |

### Run, ask, plan, checkpoint

| Command | Scope | Payload | Specific rejections |
|---|---|---|---|
| run.send | run | threadId, text, attachmentIds[] | instance_disabled, instance_needs_login, workspace_missing, attachment_type_unsupported, queue_full, ceiling_exceeded |
| run.cancelQueued | run | runId | run_not_queued |
| run.resumeQueue | run | threadId | (no-op if the queue is not paused) |
| run.steer | run | threadId, runId, text, attachmentIds[] | capability_unsupported, run_not_active |
| run.steerQueued | run | runId | run_not_queued, capability_unsupported, run_not_active |
| run.interrupt | run | threadId, runId, force? (kill the process tree; offered only after a stop went unacknowledged) | run_not_active (already terminal: returns accepted with no events, not an error) |
| run.retry | run | runId | run_not_retryable (only failed or interrupted latest run), thread_busy |
| ask.respond | run | askId, either optionId (native id passed through), answers (one per question), or decline with optional feedback text | ask_not_open (answering an answered ask with the same answer is accepted, not an error), ceiling_exceeded |
| plan.implement | run | threadId, planItemId, extraInstructions? | thread_busy, plan_not_latest |
| checkpoint.rollback | files-write | threadId, targetRunId, position (before or after that run), discardLocalChanges | thread_busy, capability_unsupported, checkpoint_pending, checkpoint_missing, dirty_worktree, rollback_provider_failed |
| checkpoint.restoreFiles | files-write | threadId, checkpointId, discardLocalChanges | thread_busy, checkpoint_missing, dirty_worktree |

`checkpoint.restoreFiles` restores files only. It appends a notice to the thread saying the
agent's conversation was not rewound, so the agent may refer to work that is no longer on disk.
It exists for providers without conversation rollback and must say so in its confirmation.

### Provider instance, device, settings

| Command | Scope | Payload | Specific rejections |
|---|---|---|---|
| instance.add | admin | kind, label, homeDir?, binaryPath?, envAllowlist? | kind_unknown, provider_not_installed |
| instance.update | admin | instanceId, label?, homeDir?, binaryPath?, envAllowlist? | instance_busy (sessions open; changes apply after they close) |
| instance.enable / instance.disable | admin | instanceId | |
| instance.remove | admin | instanceId | instance_in_use (threads still bound; UI offers to move them) |
| device.createPairing | admin | label?, scopes[], modeCeiling, ttlSeconds (max 600) | scope_not_held |
| device.cancelPairing | admin | pairingId | |
| device.setScopes | admin | deviceId, scopes[], modeCeiling | cannot_modify_self, scope_not_held |
| device.revoke | admin | deviceId | cannot_modify_self |
| settings.patch | admin (environment) or run (project) | scope (environment or projectId), changes (key → value or null to reset) | setting_unknown, setting_invalid |

### Internal (server-only, rejected from any client)

| Command | Payload |
|---|---|
| adapter.report | sessionId, attemptId, batch of normalized adapter events (05) |
| job.succeeded | jobId, result (type-specific) |
| job.failed | jobId, error, retryable, final |
| session.lost | sessionId, reason (exit code, signal, or "server restart") |
| thread.setTitle | threadId, title, source (generated) — ignored if the user renamed the thread meanwhile |

## Service calls

| Method | Scope | Params → result |
|---|---|---|
| server.info | none | → app version, protocol version, min client version, platform, capability flags |
| files.list | read | projectId or threadId, dir → entries (name, kind, size, ignored flag), truncated flag |
| files.read | read | projectId or threadId, path, maxBytes? → text or binary marker, size, encoding, truncated |
| files.search | read | projectId or threadId, query, mode (name or content), limit → matches with line and column ranges |
| files.openInEditor | read | projectId or threadId, path, line?, editorId? → opened, or editor_not_found |
| git.status | read | projectId or threadId → branch, upstream, ahead, behind, staged/unstaged/untracked counts, detached, merging/rebasing flags |
| git.branches | read | projectId → local and remote branch names, current |
| git.diff | read | threadId, from (checkpoint id, run id, or "working tree"), to → file list with change kind and line counts; per-file hunks fetched with a path parameter |
| git.commit | run | threadId, message? (generated if absent), paths? (all if absent) → commit hash |
| git.push | run | threadId, setUpstream? → pushed ref, or auth_required / push_rejected |
| git.createPullRequest | run | threadId, title?, body?, baseBranch?, draft? → url, number |
| git.pullRequestStatus | read | threadId → state, checks summary, url |
| terminal.open | terminal | scope (threadId or projectId), cwd?, shell?, initialCommand?, purpose (user, setup, action), cols, rows → terminalId |
| terminal.input | terminal | terminalId, data |
| terminal.resize | terminal | terminalId, cols, rows |
| terminal.rename | terminal | terminalId, title |
| terminal.kill | terminal | terminalId |
| terminal.list | read | scope → terminals with title, purpose, running flag |
| projectAction.run | terminal | actionId, threadId? (sets cwd to the thread's worktree) → terminalId |
| projectAction.stop | terminal | actionId, threadId? → interrupted terminal id, or not running |
| instance.startSetup | admin | instanceId → terminalId running the provider's login command with the instance's home |
| instance.checkAuth | admin | instanceId → authState (passive check only; see 05) |
| instance.refreshCatalog | admin | instanceId → catalog (may open a short-lived probe session; explicit user action only) |
| history.page | read | threadId, beforeSequence, limit → items and runs, hasMore (also served over HTTP) |
| archive.list | read | projectId?, cursor → archived thread summaries |

Terminal output, git status changes and file-watch invalidations reach clients through streams,
not through polling these calls.

## Events

One reducer per event. "Projection effect" says what the reducer changes.

| Event | Payload highlights | Projection effect |
|---|---|---|
| project.created / .updated / .reordered / .removed | project fields | projects row; removed also archives its threads |
| projectAction.created / .updated / .reordered / .deleted | action fields | project_actions rows |
| thread.created / .renamed / .settingsChanged / .bindingChanged | thread fields | threads row |
| thread.archived / .unarchived / .pinned / .unpinned / .read / .deleted | | threads flags |
| thread.statusChanged | status | threads.status (derived value, persisted) |
| run.queued | runId, ordinal, author, messageId? (absent for wake runs) | runs row, messages row |
| run.dequeued | runId, steered? | delete run and its message |
| thread.queuePaused / .queueResumed | reason (user stop, recovery) | threads.queuePaused |
| run.started | runId, attemptId, sessionId | runs.status starting → running |
| run.waiting / run.resumed | reason (ask, checkpoint) | runs.status |
| run.completed / .failed / .interrupted | failure (code, message, resetAt?), usage | runs terminal state, endedAt |
| run.attemptStarted | attempt number | runs.attempts |
| run.rolledBack | runIds[] | runs.rolledBackAt |
| message.steered | runId, messageId, state (pending, delivered, requeued) | messages row; requeued also inserts a queued run at the original position |
| item.opened / .updated / .closed | itemId, kind, status, payload (or patch) | items row |
| ask.opened / .resolved / .declined / .withdrawn / .dismissed | askId, kind, prompt, options, subagent label?, answer or feedback | asks row |
| checkpoint.pending / .captured / .failed | checkpointId, runId, root, ref, treeHash, skipped files | checkpoints row, runs.checkpointState |
| session.updated / session.lost | sessionId, status, startupPhase?, pendingBackgroundWork | sessions row |
| usage.updated | threadId, runId, tokens in/out/cached, cost?, context used and limit | runs.usage, threads.context |
| notice.added | threadId, runId?, level, code, text key and params | items row of kind notice |
| instance.added / .updated / .removed / .authChanged / .catalogChanged / .healthChanged | instance fields | provider_instances row |
| device.pairingCreated / .pairingRedeemed / .pairingExpired / .scopesChanged / .revoked | device fields (never the token) | devices row |
| settings.changed | scope, changed keys | settings rows |

Live output deltas are not events (04 "Streaming output").

## Item kinds

Common fields: itemId, runId, parentItemId? (for subagent children), sequence, kind, status
(running, done, failed, stopped), startedAt, endedAt?.

| Kind | Payload |
|---|---|
| assistant-text | markdown text (final or latest coalesced) |
| reasoning-summary | text; collapsed by default |
| command | command line, cwd, output (head and tail if truncated, with blob reference to full), exitCode?, durationMs |
| file-change | changes[] of path, change kind (added, modified, deleted, renamed with oldPath), line counts; per-file diff fetched on demand |
| tool-call | tool name, server name? (for external tools), input summary, result summary, error? |
| web-search / web-fetch | query or url, result summary |
| plan | markdown steps, status (proposed, implemented, superseded) |
| todo-list | entries of text and state (pending, in-progress, done); the latest one per run is shown pinned |
| subagent | label, agent type, own status; child items reference it as parent |
| compaction | trigger (automatic or manual), tokens before and after when known |
| notice | level (info, warning, error), code, text key and params, action? (relogin, open-settings, retry, force-stop, review-hooks) |
| usage | per-run totals (shown as the run footer) |
| unknown | original kind name and a text summary; renderers show it plainly |

## Normalized adapter events

The fixed set adapters emit (05). Each carries sessionId, attemptId and a per-session order.

| Event | Fields |
|---|---|
| session-updated | status, startupPhase?, nativeRefs, advertised options (models, modes, commands) |
| turn-updated | phase (started, ended, failed), native turn ref, initiator (user or provider, for wake runs), failure classification? |
| item-updated | native item ref, kind, status, payload or patch, parent native ref? |
| output-delta | native item ref, text chunk (unpersisted) |
| ask-opened | native request ref, kind, prompt, options with native ids, questions? |
| ask-resolved | native request ref, resolution (answered, withdrawn by provider) |
| usage-updated | token counts, cost?, context window used and size |
| background-updated | pending work count, labels |
| background-lost | labels, reason |
| error | classification, message, fatal flag |

## Streams

Client → server: subscribe (stream, params, afterSequence?), unsubscribe (subscriptionId), ack?
(not needed in v1). Server → client:

| Message | Meaning |
|---|---|
| snapshot | full state for the subscription; reset flag when it replaces client state after a gap |
| events | an ordered batch of event-derived changes, each with its sequence |
| live | an unpersisted delta (output text, terminal bytes) with the item or terminal id and a per-item counter |
| resync-item | the server dropped live deltas for this item; fetch it again |
| heartbeat | sent when idle so dead sockets are detected within ~30 s |

Shell snapshot contents: server info, projects (id, name, icon, color, order, root label, current
branch), active thread summaries (id, projectId, title, status, unread count, pinned, last
activity, branch, instance label, model label, open-ask flag), project actions, provider
instances (id, kind, label, enabled, authState, health, capability summary, catalog version),
paired devices (if admin scope), environment settings visible to the client. Archived threads
come from `archive.list`.

Thread snapshot contents: the thread record, the latest runs window, the items of that window
(bounded by count and bytes), open asks, queued runs, checkpoint states for those runs, session
status, context usage, and `hasOlder`.

## Error codes

Every code has a translated user message and, where useful, an action. Codes are stable; new
ones are additive.

| Code | Shown as / action |
|---|---|
| validation_failed | "That request was not valid" (bug signal; logged) |
| not_found | The item no longer exists; client drops it |
| unauthenticated / permission_denied | Sign in again / "This device can't do that" |
| version_unsupported | Update screen |
| thread_busy, run_not_active, run_not_queued, run_not_retryable, plan_not_latest, ask_not_open, stale_order | Refresh state; usually a race, no toast |
| capability_unsupported, mode_unsupported, model_unknown | Explain what the provider can't do |
| instance_disabled, instance_needs_login, instance_busy, instance_in_use, kind_unknown | Open provider settings / run setup |
| provider_not_installed, provider_version_unsupported | Install or update hint (05 rule 13) |
| usage_limit (resetAt) | "Limit reached, resets at …"; retry enabled after reset |
| auth_required | Re-login action for the instance |
| process_lost | "The agent stopped unexpectedly"; retry |
| provider_error | Provider message, sanitized |
| cancelled | Not an error; shown as interrupted |
| workspace_missing, path_not_found, path_not_directory, path_outside_project, project_exists | Fix the project path |
| file_too_large, binary_file | Preview fallback |
| not_a_git_repo, git_unavailable, git_failed, dirty_worktree, push_rejected, worktree_failed, binding_locked | Git-specific message and action |
| checkpoint_pending, checkpoint_missing, rollback_provider_failed, workspace_busy, submodule_changes | Explain; nothing was changed |
| ceiling_exceeded, scope_not_held | "This device can't act on threads in this mode" |
| server_starting | Wait and retry automatically (HTTP 503) |
| attachment_type_unsupported, payload_too_large, queue_full | Limit text |
| pairing_invalid, pairing_expired, rate_limited, device_revoked, cannot_modify_self | Pairing screen messages |
| setting_unknown, setting_invalid | Inline field error |
| editor_not_found | Pick an editor in settings |
| internal | "Something went wrong" with a log correlation id |

## Capabilities

Declared per instance (after the adapter knows the installed version) and summarized in the
shell stream.

| Capability | Values |
|---|---|
| resume | boolean |
| steer | boolean |
| rollback | none or conversation |
| fork | boolean (unused in v1 UI) |
| subagents | boolean |
| plan | none, or plan mode with plan items |
| runtimeModes | subset of supervised, auto-edit, full-access |
| attachments | image types, file types, max bytes |
| liveModelChange | boolean |
| backgroundWork | boolean |
| usage | tokens, cost and context window flags |
| slashCommands | boolean (list comes with session-updated) |
| questions | boolean (agent can ask structured questions) |
| compaction | none, automatic, or automatic and manual |

## Settings keys (v1)

**Environment (server-owned):** remote access enabled, bind address, port, TLS certificate and key
paths, default instance, worktree base directory, title generation on/off, commit message
generation on/off, session idle timeout, job concurrency cap, max attachment size, retention
(event count and days, receipt hours, deleted-thread grace days), log level.

**Project (server-owned overrides):** default instance, default model selection, default runtime
mode, base branch for new worktrees, extra ignored folders for the file tree.

**Client (client-owned, stored locally):** theme id, custom theme, UI font and size, code font and
size, density, Enter-to-send, keybinding overrides, notification toggles (asks, run finished,
errors, sound), panel sizes and visibility, sidebar grouping and sort, last opened route, reduce
motion override.

## Default keybindings

Defaults only; all rebindable. "Mod" is Ctrl on Windows/Linux and Cmd on macOS.

| Action | Default |
|---|---|
| Command palette | Mod+K |
| New thread in current project | Mod+N |
| Send / newline | Enter / Shift+Enter (swappable in settings) |
| Stop the running turn | Esc in the composer, Mod+. anywhere |
| Toggle left panel / right panel | Mod+B / Mod+Alt+B |
| Toggle terminal drawer | Mod+` |
| Open diff / files tab | Mod+Shift+D / Mod+Shift+E |
| Search threads | Mod+Shift+F |
| Previous / next thread | Mod+[ / Mod+] |
| Jump to thread 1–9 in sidebar | Mod+1 … Mod+9 |
| Focus composer | Mod+L |
| Settings | Mod+, |
