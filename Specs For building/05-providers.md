# 05 — Providers

Provider-specific protocols, quirks and credentials live **only inside adapters**. The core and
clients read declared capabilities and never branch on provider names.

## Adapter contract (behavioral)

An adapter is created per provider instance. It must offer:

| Ability | Behavior |
|---|---|
| Describe | Return capabilities, available modes, and (when obtainable passively) a catalog of models and per-model options |
| Open session | Start or resume a session for a thread with cwd, mode, model selection, injected tools, and an optional native resume reference. Returns a session handle |
| Start turn | Deliver a user message with attachments |
| Interrupt | Cancel the active turn |
| Steer | (optional) deliver an additional user message into the active turn |
| Respond | Deliver an approval decision or question answers for an Ask |
| Rollback | (optional) roll the provider's conversation back to a given turn |
| Close | Stop the session and release resources |
| Event stream | A stream of normalized events, ordered per session |

**Capabilities (all booleans or lists, honest):** resume, steer, rollback, fork, subagents,
planMode (and whether it yields plan items), permission modes enforceable, attachments types,
live model change, background work, usage reporting.

**Normalized events** (about ten; keep closed): session-updated, turn-updated (started, ended,
failed with classification), item-updated (any item kind with status), ask-opened, ask-resolved,
usage-updated, background-updated, background-lost, output-delta (unpersisted live text), error.
Failure classification includes at least: usage_limit (with reset time when known), auth_required,
process_lost, cancelled, provider_error, workspace_missing (codes and their UI in 14).

## Rules (MUST)

1. **Declare only what truly works.** An enabled capability that fails at runtime is a bug.
2. **Never emulate a permission mode.** Offer only modes the provider enforces itself.
3. **Pass native option ids through unchanged** for approvals and questions; every Ask can be
   declined.
4. **Passive health checks.** Background status or model probes must never open a session that
   starts tool servers, runs hooks or launches a login flow. Heavier probes happen only on explicit
   refresh or setup.
5. **Route by instance, not kind.** Session state, catalogs and credentials belong to an instance;
   two accounts on one kind never share mutable state. Environment variables the instance did not
   configure are stripped from the child process.
6. **"Default" is a label, not a model id.** Never send it to a provider; clear the selection.
7. **Lazy options.** Providers often advertise options only after a session opens or a model
   runs. Wait for advertisement before applying settings; skip stored options not offered.
8. **Stop is gated** on the provider's turn-started signal.
9. **Every terminal path settles** open tools, subagents, asks (see 04).
10. **Classify quota errors** as usage_limit.
11. **Symlinked workspaces.** Providers that compare canonical paths break if cwd handling is
    inconsistent; normalize once and test with a symlinked project root.
12. **Attachments stay outside the project tree.** Store uploads in the data directory and pass
    paths; never copy them into the repo to dodge a sandbox.
13. **Updates only through an owning installer.** Offer "update provider CLI" only when the
    executable path proves a known installer owns it; otherwise manual-only.
14. **Subagent and child turns** are items nested under their parent; their completion never
    closes the parent run. Subagent usage is left out of the thread's context meter.
15. **Resume failures are classified, not lumped.** If the native conversation no longer exists,
    start a fresh session with a **context handoff** (a bounded summary of the thread's recent
    messages sent as the first input) and a visible notice; never fail every later send. If a
    resume is rejected for a transient reason (network, busy, timeout before the prompt), keep the
    native reference and retry later; dropping it loses the conversation.
16. **One canonical working directory per native session.** Many CLIs key their stored
    conversations by cwd. Resolve the path once (symlinks included) and use that exact string for
    the session's life. Changing a thread's binding or moving its folder is a handoff, not a
    resume. Project-level agent settings still resolve from the main checkout when the thread runs
    in a worktree.
17. **Usage limits can pause instead of fail.** A limit hit mid-turn may hold the run in
    `waiting` until the reset time (the user can stop it). Exhausted rate-limit retries count as a
    usage limit. Store reset times as absolute timestamps; never replay a stale limit.
18. **Usage accounting.** Deduplicate usage the provider replays when resuming. Take the context
    window size from what the CLI reports, not a table. A context reset (clear) resets the meter.
19. **Decode child output with a stateful decoder**, because multi-byte characters split across
    chunks. Truncate only at code-point boundaries. Never trim or normalize path strings.
20. **Side calls** (title, commit message, PR text) run as one-shot, non-agentic calls with hooks,
    plugins, tool servers and session persistence turned off, so they leave no throwaway
    conversations behind. They still honor the instance's launch settings (proxy, config
    directory). Retry once without images if the model rejects them; never retry a refusal.
21. **The user's own tool servers.** Providers may start the user's configured MCP servers at
    session open. On busy machines registration can time out: retry the open once with a fresh
    session. A resumed session waits for its tool servers before the first turn.

## Claude Code adapter (direction)

- Use the official Claude Agent SDK for Node (`@anthropic-ai/claude-agent-sdk`). **Verify its
  current API against its docs before building.**
- Use its streaming-input mode so one process serves many turns, with an async queue feeding user
  messages. Enable partial-message events to get live deltas.
- Map CodeForge permission modes to the SDK's native permission modes; handle approvals through
  its permission callback (the tool-use request becomes an Ask; the user's decision becomes the
  callback's return). Questions the agent asks the user surface through the same mechanism.
- Resume via the SDK's session id; persist it as a native ref on the thread's session.
- Settings sources: do not load user/project settings implicitly unless the instance opts in;
  explain what is loaded in the setup UI.
- Account instances: each instance points the CLI at its own config directory so logins differ.
  Sign-in happens in a terminal tab running the CLI's login command; the adapter detects success
  by a passive auth check.
- Subagents: map their lifecycle to nested subagent items; background tasks set
  pendingBackgroundWork.
- Rollback: supported only to the extent the SDK can rewind a conversation to a message; declare
  accordingly, otherwise report unsupported and let the checkpoint flow reject early.
- Below full-access, never mark the project folder as trusted on the user's behalf.
- The CLI refuses its bypass mode when running as root; report that as `mode_unsupported` with
  the reason, not as a crash.
- Plan mode must block writes even if the permission mode would allow them.
- Mode and option availability can differ per model; re-read them when the model changes.
- Usage: surface per-turn token/cost info when provided; classify rate-limit and quota messages.

## Codex adapter (direction)

- Use the Codex CLI's app-server mode: a long-lived child process speaking JSON-RPC over stdio.
  **Verify the current protocol schema (generated from the CLI itself) before building;** generate
  types from it rather than hand-writing them.
- Lifecycle: initialize handshake, start or resume a thread, start turns, stream notifications for
  items and deltas. Approvals arrive as server-to-client requests that must be answered.
- Interrupt via its turn-interrupt request. Steering is supported where the protocol offers
  mid-turn input; declare capability from what is actually advertised.
- Map sandbox/approval policies to CodeForge modes, offering only modes that map one-to-one.
- Instances separate by a per-instance home/config directory.
- Rollback and fork: declare only if the protocol supports them for the installed version; check
  version at open time and degrade capabilities for older versions.
- **JSON-RPC client rules:** every request has a timeout; a failed write, closed stdout or process
  exit rejects every pending request at once; an exit before the handshake reports the exit
  reason and stderr tail, not a broken pipe; unknown notifications or enum values are logged and
  skipped, never fatal (the CLI moves faster than any pinned schema). If one app-server process
  serves several threads, an unresponsive one is retired and must not block other threads.
- Approval-policy rejections that come from administrator-managed requirements on the machine
  surface as a notice that names the policy, not as a generic failure.

## Generic ACP adapter (milestone 8)

Follows the Agent Client Protocol specification strictly. **No agent-specific special cases in the
shared adapter.** If an agent deviates from the spec or lacks a feature, capabilities degrade; a
dedicated flavor is allowed only for first-party drivers needing behavior beyond the spec. Provide
a registry of known agents (id, launch command, install hint) as data, not code.

## Model catalog

Ship a bundled, versioned manifest of known models and metadata (display names, option schemas,
minimum CLI versions for features) so the app starts offline. A newer remote copy may override the
bundle only if its `updatedAt` is greater; bump `updatedAt` on every edit. Broken-version minimums
live in the manifest, not in code constants. Tests use synthetic model names.

## Instance management (accounts)

The user thinks of instances as **accounts**. Server behavior:

- **Add:** pick a kind and a name (default "Personal"). The label becomes "<Kind> <name>". The
  server proposes a config directory in the user's home named after the provider's own default
  directory plus a slug of the name (for example a `-work` suffix), adding "-2", "-3" on
  collision. The user can change it. Isolation comes from pointing the CLI at that directory
  through the variable the CLI itself documents for its config home (verify per CLI; at the time
  of writing Claude Code and Codex each have one). Nothing else is shared between instances.
- **Set up:** opens a terminal on the server with the instance's environment and the provider's
  login command **typed but not run**, so the user reviews it and presses Enter. Its cwd is the
  server's home directory, not a project. When the command exits or the terminal closes, the
  server runs a passive auth check. Success shows the signed-in identity (masked until clicked).
  If the terminal cannot open, or the client lacks the terminal scope, show the equivalent command
  for the user to run on the server machine, then a "check again" button. The setup terminal's
  scrollback is discarded when it closes, because it may contain codes.
- **Details:** provider, status, identity, config directory, CLI version, label, accent color and
  per-instance settings. Clearing a field removes that setting rather than storing an empty value.
- **Check auth** (passive), **refresh catalog** (explicit), **disable**, **remove** (never deletes
  the CLI's own files; refused while threads are bound unless they are moved first).
- **Default account for new threads:** a per-client choice, "same as the open thread" by default.
  It applies only to new threads, unless the project has its own default. If the carried model
  belongs to the chosen account it is kept, otherwise that account's last-used model is used.
  A stored choice that no longer exists reads as "same as the open thread" but is not erased.
- **Moving a thread:** existing and running threads never change account when the default changes.
  A thread moves only through its own model/account picker, only when idle. If both instances
  share the same native history store (their config directories resolve to the same canonical
  path), the native conversation continues. Otherwise the move is a context handoff (rule 15) and
  the UI says so first. If the new account rejects the carried history, start fresh with a notice. Every thread row shows its
  account's icon or accent so mixed accounts are visible.

## Adapter test kit (build first)

A fixture player feeds recorded provider traffic (captured from the real provider and stored as
files) into an adapter or through the real core, and asserts resulting events and projections.
Hand-written protocol frames are allowed only for failure paths a real provider cannot produce on
demand. A free "replay" provider that plays a scripted conversation is a first-class provider kind
used by UI development and end-to-end tests.
