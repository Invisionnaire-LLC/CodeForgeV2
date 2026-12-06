# 09 — Client Runtime

A framework-free package shared by the web app and the desktop renderer. It owns connection
management and domain state so reconnect and multi-environment behavior cannot diverge between
surfaces. The UI supplies platform services (storage, notifications, clipboard) and rendering.

## Responsibilities

1. **Connection manager:** one connection per environment; states: connecting, authenticating,
   live, degraded (stale), offline, auth-failed, version-mismatch. Automatic reconnect with
   exponential backoff and jitter. On window focus, a network change or an unanswered request,
   **probe** the existing socket first and replace it only if the probe fails. OS "offline"
   reports are unreliable (especially for loopback), so a manual reconnect must work even while the
   OS says offline. A failed HTTP token refresh never tears down a healthy socket. A failed
   subscription is shown as that stream's error, never as "reconnecting" while the transport is
   fine. Expose
   connection state as observable data for the UI.
2. **Environment registry:** list of known environments (local, and paired remotes) with their
   tokens in secure storage. v1 UI shows one active environment, but state is keyed by
   environment id everywhere so adding more later is not a rewrite. An unreachable environment's
   settings never fall back to another.
3. **Stores (observable, immutable updates):**
   - shell store (projects, thread summaries) fed by the shell stream;
   - thread stores (items, asks, runs) fed by thread streams, created on open and torn down after
     a short grace period when closed;
   - terminal buffers;
   - provider and settings caches;
   - draft store (composer drafts per thread, persisted locally).
4. **History paging:** fetch older pages on scroll, merge with live items by sequence without
   duplicates or reordering; keep memory bounded by trimming far-off pages when the user is at
   the bottom.
5. **Command layer:** one typed function per command; generates command ids; retries safely with
   the same id on connection loss; optimistic updates only where the server's response can be
   reconciled (message sent, rename, archive) and always rolled back visibly on rejection. All
   UI entry points (buttons, palette, shortcuts, menus) call the same functions.
6. **Permission awareness:** exposes what the current connection's scopes allow so UI can hide or
   disable controls. The server still enforces.
7. **Version skew handling:** surfaces the handshake result; offers "reload" or "update server".
8. **Persistence adapter interface:** local key-value storage for preferences and drafts,
   implemented by the web (browser storage) and desktop (file) layers.

## Rules (MUST)

- Raw transport calls are private to this package. UI code never calls the socket directly.
- Applying a stream message is idempotent and order-safe: reapplying the same sequence does not
  change state; a gap triggers resync of that stream only.
- State updates are batched per animation frame for high-frequency streams so React does not
  re-render per delta; selectors are narrow so a delta in one thread never re-renders the
  sidebar.
- No timers decide server-owned facts (settled, running, unread). Local timers may only drive
  presentation (relative time labels, spinners).
- On reconnect after a long gap, thread stores request a snapshot instead of replaying thousands
  of events.
- **A missing row never proves a deletion.** Snapshots are bounded and omit old or idle rows, so
  any action that deletes data or worktrees confirms with the server first.
- Cached state and its replay cursor are committed together; an update that was cancelled never
  advances the cursor.
- Everything is testable without a browser: provide a fake transport and a fake clock.
