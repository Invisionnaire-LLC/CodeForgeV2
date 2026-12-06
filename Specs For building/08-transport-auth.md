# 08 — Transport, Streams, Auth

## Endpoints

One HTTP server, one port, configurable bind address (loopback by default; LAN only when the user
enables remote access).

- **WebSocket `/ws`**: authenticated bidirectional channel carrying commands (request/response
  with correlation ids), and subscriptions (server-pushed streams).
- **HTTP**: health and version (no auth, no secrets), bounded thread-history pages, attachment
  upload, attachment and blob download (authenticated, with short-lived signed URLs for use in
  `<img>`), pairing redemption, static web bundle (headless mode).
- **Attachment upload:** an authenticated POST (run scope) streams the file to the data directory,
  checks size and type limits while streaming (not after), stores it by content hash and returns
  an attachment id. `run.send` references ids, never inline bytes. Attachments no run references
  are removed by maintenance after a day.

## Headless server CLI

The same server binary runs without the desktop shell: `serve` (options: data directory, bind
address, port, TLS cert and key), `pair` (prints a one-time pairing URL and code for the first
browser, since a headless server has no authenticated client to create one), `devices` (list and
revoke), `version`, and `doctor` (checks git, provider CLIs, PTY support and data-directory
permissions, read-only). `pair` talks to the running server through a local owner-only channel,
or writes the offer straight to the database when the server is stopped.
- Dev mode is single-origin: the web dev server proxies the API paths to the server. The web
  bundle never contains a hard-coded server address.

## Message framing and versioning

- Every message has a type, a correlation id (for requests), and a payload validated against a
  contracts schema on both ends. Unknown message types from a newer peer are ignored with a log;
  unknown fields are tolerated (additive evolution).
- On connect the handshake exchanges protocol version, min supported peer version, app version and
  capability flags. If the client is too old for the server, show a "please update" screen; if the
  server is older, the client hides features it lacks. Do not crash on skew; tests simulate skew.
- Errors on the wire are `{code, message, details?}` with stable codes; messages are safe to show.

## Streams (subscriptions)

1. **Shell stream** — what the sidebar needs: projects, thread summaries (title, status, unread,
   lastActivity, branch, provider), devices online, provider instance health. Starts with a
   snapshot, then small diffs tagged with the global sequence. Never includes message bodies.
2. **Thread stream** — one open thread: the recent window of items (size-limited), then live
   events. Older history is fetched by HTTP pages (cursor by item sequence). Includes unpersisted
   output deltas for the thread being viewed. A thread can have several viewers.
3. **Terminal stream** — per terminal; replays scrollback then live chunks.
4. **Diagnostics stream (optional)** — server health, running processes counts.

Rules:
- Each stream message carries a sequence; on reconnect the client sends the last sequence it
  applied. The server replies with replay if still within retention, else a fresh snapshot with a
  "reset" marker. Snapshots and replays are bounded in size.
- Subscriptions send only what a client displays. Strip fields the UI never renders in a wire
  projection layer, and measure bytes in tests (see 12).
- Per-subscriber buffers are bounded; overflow triggers coalescing and a resync marker.
- Only the currently viewed thread has a thread stream; background threads are covered by the
  shell stream's summaries.

## Authentication

- **Local desktop:** the shell obtains a bootstrap token at server start through a private
  channel (child-process arguments are visible to other users, so use an inherited pipe or a
  file with owner-only permission) and passes it to the renderer. Loopback-only servers still
  require the token.
- **Pairing a remote device:** a user on an already-authenticated client creates a pairing offer:
  a one-time code with a short expiry, shown as text and QR/URL. The new device exchanges it for
  a long-lived device token (stored on the device; stored hashed on the server). Codes are
  single-use, rate-limited and logged. Revoking a device invalidates its token and closes its
  sockets.
- **Transport security:** loopback may be plain; any non-loopback bind must either require TLS
  (user-provided or a tunnel) or show a prominent warning and refuse by default. Redact tokens in logs.
- **WebSocket authentication:** browsers cannot set headers on a WebSocket upgrade. The client
  exchanges its token over authenticated HTTP for a short-lived, single-use connection ticket and
  presents the ticket when opening the socket. Tickets expire within seconds and are bound to the
  device.
- **Where a token may be sent:** before sending a credential, the client checks that the endpoint
  identifies itself as the expected environment id. A token obtained over HTTPS is never sent
  over plain HTTP. A shareable endpoint never falls back to loopback. A pairing secret travels in
  the URL fragment (never sent to servers or logged) and is stripped from browser history after
  use.

## Authorization (scopes)

Authentication of a socket does not authorize every method. Every command and subscription
declares a required scope; the server checks it on every call (server authoritative; UI hides
controls as a courtesy only).

| Scope | Allows |
|---|---|
| read | shell and thread streams, history, file listing/reading (path rules in 07) |
| run | send/steer/interrupt/queue, answer asks, thread edits |
| files-write | anything that writes files outside agent runs (rollback, restore) |
| terminal | open/input/resize terminals |
| admin | provider instances, settings, device management, project add/remove, update |

Local desktop clients have all scopes. Paired devices get a chosen subset when paired (default
read + run). Changing a device's scopes takes effect on its next call.

**Permission-mode ceiling.** `run` on a full-access thread, or `terminal`, is equivalent to a shell
on the machine. Each device therefore also has a **mode ceiling** (supervised, auto-edit or
full-access; default supervised for paired devices). A device may view any thread, but may send,
steer or answer Asks only on threads whose runtime mode is at or below its ceiling, and may never
raise a thread's mode above it. The pairing screen says this plainly. Pairing and token exchange
can only narrow a grant, and minting a pairing offer requires holding every scope and the
ceiling it grants.

## Security notes

- Validate every filesystem path server-side (rules in 07).
- Requests that arrive before the server is ready (migrations, recovery) get a 503 with a
  retry hint rather than hanging.
- Treat attachments as untrusted; enforce size and type limits; never execute them.
- Rate-limit pairing and auth failures; lock out after repeated failures for a short time.
- Do not expose the server on a public interface without TLS and an allowlist decision from the
  user. The default install must never listen beyond loopback.
- CORS and Origin checks: accept WebSocket upgrades only from the app's own origins or from
  paired remote origins; reject others.
- A `SECURITY.md` in the new repo states the model above and how to report issues.
