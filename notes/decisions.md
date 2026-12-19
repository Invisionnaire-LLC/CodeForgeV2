# Decisions

Choices the spec left open, and every deviation from it, with the reason. Newest last.

## M0 — Foundations (2026-12-05)

1. **Linter and formatter: Biome 2.6.** One fast tool for both; its `noNodejsModules`,
   `noExplicitAny`, `noNonNullAssertion` and `noConsole` rules cover custom rules 1 and 2 from
   spec 12. Biome's GritQL plugins are the route for the remaining custom rules.
2. **Package boundary check: `scripts/check-boundaries.ts`** instead of dependency-cruiser. It
   checks each `package.json` against the dependency direction in 02 and scans every source import
   (workspace packages, Node built-ins in pure packages, relative paths leaving a package). The
   rules live in `scripts/boundaries.ts` and are unit-tested. Biome's `noNodejsModules` gives the
   same built-in check in the editor.
3. **TypeScript 7 (native compiler)**, strict, with `noUncheckedIndexedAccess`,
   `exactOptionalPropertyTypes` and `erasableSyntaxOnly`.
4. **Source runs without a build step.** Workspace packages export `src/index.ts`, and imports use
   `.ts` extensions, so Node's built-in type stripping runs the server directly (hence
   `engines.node >= 22.18`). Vite handles the web app. Release builds will bundle the server into
   one file (spec 11).
5. **Packages are created when a milestone needs them.** M0 has `contracts`, `shared`, `server`
   and `web`. `core` and `client-runtime` arrive in M1, `providers-claude` in M2,
   `providers-codex` in M5 and `desktop` with the size spike and M6. The boundary rules already
   list all nine, so a new package is checked from its first file.
6. **Default port 4319**, bound to `127.0.0.1`.
7. **Data directory.** The `--data-dir` flag wins, then `CODEFORGE_HOME`, then the per-user default:
   `%LOCALAPPDATA%\CodeForge` (Windows), `~/Library/Application Support/CodeForge` (macOS),
   `$XDG_DATA_HOME/codeforge` or `~/.local/share/codeforge` (Linux). Dev builds append `-dev`.
   A `codeforge-home.json` marker claims the directory for one build kind, and **both** directions
   of mismatch are refused, not only dev opening installed data (spec 06). The database `meta`
   check in M1 is a second layer. Build kind comes from a bundler define
   (`__CODEFORGE_BUILD_KIND__`), never from an environment variable, so running from source is
   always a dev build.
8. **Settings storage.** Spec 02 says "one settings file per scope", while spec 06 has a
   `settings` table. Reading: server-owned scopes (environment and project overrides) live in the
   database `settings` table. Client preferences live in client storage. Before the database
   opens, the server uses a **bootstrap config** (data dir, host, port, log level), resolved as
   flag > environment variable > default.
9. **Logging.** JSON lines through an async, batched, size-rotated file sink, plus pretty console
   output in dev. Credential-looking keys (`token`, `secret`, `password`, `authorization`,
   `cookie`, `apiKey`, `credential`) are redacted in the logger before any sink sees them. Rotation
   size and count are set when `serve` lands in M1 (starting at 10 MB × 5).
10. **UUIDv7 generated in `shared`**, with no dependency. A 12-bit counter in `rand_a` keeps ids
    from one generator monotonic within a millisecond and across clock steps backwards (RFC 9562
    method 1). The clock and random source are injected.
11. **Protocol versioning** is one integer `PROTOCOL_VERSION` plus `MIN_PEER_PROTOCOL_VERSION`,
    compared symmetrically by `compareProtocol` on both sides.
12. **Additive wire evolution.** Zod objects strip unknown keys, so fields from a newer peer are
    tolerated. Unknown enum values (for example error codes) are rejected, so a client must map
    a failed parse to a generic error, never crash.
13. **Vitest browser mode and Playwright** are added with the first component and end-to-end tests
    (M1–M2), not in M0, to avoid installing browsers before there is UI to test.
14. **CI** runs on Windows, macOS and Linux with Node 24 (the Node in Electron 45), plus Linux
    with Node 22 (the minimum).
15. **SQLite: `node:sqlite`.** Confirmed under Electron 45 (Node 24.23): no warning, WAL, a
    separate read connection and online backup all work. See `spikes/sqlite.md`.
16. **i18n.** A flat key catalog (`packages/web/src/i18n/en.ts`) and `t(key, params)` with `{name}`
    placeholders. A lint rule against string literals in JSX is still to write (custom rule 4).

## M0 — Spike results (2026-12-05)

17. **PTY: `@lydell/node-pty`** (pinned exact version), with `node-pty` as the drop-in fallback.
    It is prebuilt for every target including Linux, has no install scripts, and ships only the
    target architecture's binaries. See `spikes/pty.md`.
18. **The desktop server child runs on Electron's own Node** (`ELECTRON_RUN_AS_NODE=1`), bundled
    by esbuild into a single ESM file. No separate Node runtime ships. In production the server's
    Node version is therefore Electron's (24.23 today).
19. **Provider CLIs are not bundled.** The Claude Agent SDK's optional dependency is a 381 MB
    native CLI per platform. CodeForge installs the SDK without it and points
    `pathToClaudeCodeExecutable` at the user's `claude`. Codex likewise uses the user's `codex`.
    This keeps the installer near 114 MB and matches "bring your own subscription". Minimum
    supported CLI versions go in the model catalog manifest (spec 05).
20. **Installer budget (Windows x64): 130 MB installer, 360 MB unpacked, 60 files**, measured
    against a 113.6 MB / 326.6 MB / 24-file hello-world. Enforced in CI from M6. See
    `spikes/installer-size.md`.
21. **Spec 05 corrections found by the provider read-throughs** (details in `spikes/`). Each is
    to be settled when its adapter is built:
    - Claude: always pass `settingSources` (the default loads everything) and always pass the
      permission mode. Approvals have no native option ids; rollback is partial (resume at a
      message, plus file rewind only with checkpointing on from the start). Catalogs need a
      spawned CLI, so they are an explicit probe.
    - Codex: no version in the handshake (use `codex --version`), no `thread/rollback` (declare
      rollback unsupported), `turn/steer` is not advertised (gate on version), usage-limit errors
      carry no reset time (read the rate-limit state), and two approval kinds have no decline.
    - **Open for M5:** Codex runs commands it judges safe without asking, so only full-access maps
      one-to-one. The spec's "offer only modes that map one-to-one" would hide supervised and
      auto-edit for Codex. This needs a product decision before M5.

## M1 — Walking skeleton (2026-12-05)

22. **Commits are synchronous.** `node:sqlite` is synchronous, so decide → reduce → commit runs in
    one `BEGIN IMMEDIATE` transaction on the single writer connection, and publishing follows in the
    same tick. All commits therefore serialize, including those of different threads. Spec 04 rule 5
    allows threads to commit concurrently; with one writer (spec 06) and sub-millisecond commits,
    serializing is simpler and loses nothing measurable. Revisit if commit latency budgets (M2)
    say otherwise.
23. **Ids reach deciders through `ctx.newId`.** The engine passes the generator in the decide
    context, so deciders stay deterministic under a seeded clock and still never call a global.
24. **Receipts are stored for client commands only.** Internal commands (`adapter.report`,
    `job.*`, `run.begin`, `run.lost`) are never retried over a network, and storing one receipt per
    streamed batch would bloat the table.
25. **`project.create` is checked by the server before deciding.** The path is resolved with
    `realpath` once, compared case-insensitively on Windows, and passed to the decider as
    `pathCheck`. Deciders stay free of I/O.
26. **Live text uses offsets.** `live` messages carry the UTF-16 offset where a chunk starts. Item
    text only ever grows, so clients extend the known prefix, ignore duplicates, and skip gaps until
    the next persisted `item.updated` (full text, at most once per 100 ms batch window). Structural
    adapter events (item open or close, turn end) flush the batch immediately.
27. **Thread status counts queued runs as running** (03: "queued-and-next").
28. **Known M1 gaps, each owned by a later milestone:**
    - No authentication yet: loopback only, and WebSocket upgrades are refused from foreign
      Origins (403). The bootstrap token and pairing are M6 (spec 08 requires a token even on
      loopback).
    - After a restart the queue advances on its own. The paused queue and "resume queue" are M3.
    - Recovery fails begun runs as `process_lost` and returns running jobs to pending, but process
      reaping, crash-loop caps and `runtime-continue` are M3.
    - The timeline is not virtualized and has no history paging; the snapshot window is 50 runs
      or 2,000 items (M2 budgets, M3 paging).
    - Titles stay "New thread"; title generation is a later job.
    - The web bundle is one 500+ KB chunk; code splitting comes with the budgets.
29. **Markdown** goes through `react-markdown` with `remark-gfm` and `skipHtml`: raw HTML from
    agents is never rendered, and links open in a new tab with `noopener noreferrer`. Code
    highlighting lands with the M2 item renderers.
30. **`packages/e2e`** holds integration tests that start the real server and drive it through the
    real client runtime over a WebSocket. Its boundary rule may depend on server and
    client-runtime, which no shipped package may do.
31. **Stores use vanilla Zustand inside `client-runtime`** (framework-free), with React binding
    through `zustand`'s `useStore` and narrow selectors. Stream messages for a thread are applied
    once per frame (16 ms). TanStack Router provides `/` and `/thread/$threadId`.

## M2 — Real agent: Claude (2026-12-05)

32. **`providers-claude` drives the user's own `claude`** through `@anthropic-ai/claude-agent-sdk`
    0.3.337 (pinned exactly), with `pathToClaudeCodeExecutable`. The SDK's per-platform CLI
    packages are excluded through `ignoredOptionalDependencies` in `pnpm-workspace.yaml`, so the
    SDK adds 5.2 MB instead of about 400 MB. Detection is passive: `where`/`which` plus
    `--version`, and CLI 2.1.326 or later is required. Only a native executable is supported for
    now; `.cmd` shims need a shell (M5).
33. **The server spawns the CLI** through the SDK's `spawnClaudeCodeProcess` hook (host interface,
    spec 02): `windowsHide`, with stderr to the debug log. Process-group and job-object containment
    plugs in here in M3.
34. **The adapter is a pure translator plus a thin session.** `translate.ts` maps SDK messages to
    normalized events with no SDK runtime import. `adapter.ts` wraps `query()` in streaming-input
    mode (one process serves many turns), with `includePartialMessages`, `settingSources: []` and
    the permission mode always passed (mismatches 1–2 in `spikes/claude-agent-sdk.md`).
35. **Mode mapping:** supervised → `default`, auto-edit → `acceptEdits`, full-access →
    `bypassPermissions` (with `allowDangerouslySkipPermissions`). M2 threads are supervised; the
    mode picker comes with M5.
36. **Approval options are adapter-defined,** because the SDK has no native option ids: `allow`,
    `allow-session` (offered only when the SDK suggests rules; they are re-scoped to
    `destination: "session"` so CodeForge never writes the user's settings files) and `deny`.
    Declining sends the user's feedback as the deny message. Questions (`AskUserQuestion`) are
    answered by question text.
37. **New events beyond the catalog:** `run.stopRequested` (it sets `runs.stop_requested_at`; once
    accepted, the run settles `interrupted` whatever the provider reports, spec 04) and an
    `InstanceView` list in the shell snapshot. `run.waiting`/`run.resumed` and the `ask.*` events are
    from the catalog. Migration 2 adds `asks` and `runs.stop_requested_at`.
38. **Stop of a queued run** ends it at once as `interrupted`. Returning its text to the composer and
    pausing the queue are M3.
39. **Partial output after Stop is `stopped`.** The CLI closes content blocks normally after an
    interrupt, so the translator marks blocks that close after Stop as `stopped`. The live
    recording showed the bug; the replay test locks the fix in.
40. **Empty blocks never show.** Text and reasoning items open on their first text, because
    thinking can arrive redacted and empty.
41. **Subagent traffic is not shown yet.** The parent `Task`/`Agent` call appears as a `subagent`
    item; nested child items come later.
42. **Fixtures:** `CODEFORGE_RECORD_FIXTURES=<dir>` records every adapter-boundary entry (turn,
    SDK message, permission, answer, interrupt, exit). Each entry passes through
    `sanitizeFixtureEntry`, which replaces the cwd with `/workspace`, the home folder with `~` and
    the OS user name with `user`, drops the init inventory (tools, skills, plugins, connectors,
    sockets, memory paths) and `commands_changed` lists, and reduces rate-limit info to status,
    reset time and limit type. `createFixtureAdapter` replays a fixture through the real translator,
    engine and SQLite, pausing where the live session waited for a person.
43. **Finding: claude.ai connectors load despite `settingSources: []`.** The second `init` of the
    recorded session listed the account's connected claude.ai MCP servers. Spec 05 rule 21 expects
    the user's tool servers to start; whether CodeForge should isolate them (`strictMcpConfig` with
    an empty `mcpServers`) is a per-account setting for M5.
44. **Markdown keeps single line breaks** (`remark-breaks`), because agents write one item per line.

## M3 — Durability (2026-12-06)

45. **Attachments (S18) moved out of M2.** They are unbuilt and tracked for before M7. `run.send`
    still rejects attachment ids with `attachment_type_unsupported`.
46. **Recovery continues resumable runs.** A run whose process was lost (server restart or agent
    exit) continues as a new attempt when the provider declares `resume`, the run was not waiting on
    an ask, no Stop was accepted, the thread is not archived, and `recoveries < RECOVERY_CAP` (2).
    The continuation reopens the provider's conversation (`thread_sessions.native_session_id`)
    and sends `CONTINUATION_TEXT`. Partial items of the lost attempt end `failed`. Otherwise the
    run fails `process_lost` with a notice offering Retry. Nothing ever answers an ask; a run
    waiting on one fails.
47. **Notices are `item.opened` of kind `notice`** rather than a separate `notice.added` event.
    The text is a catalog key plus params, and the client translates it. Watchdog notices carry
    a `notice:<kind>:<attempt>` native ref, so each appears once per attempt.
48. **New events:** `run.retried`, `run.recovering`, `run.dequeued` (carries the text back to the
    composer), `message.steered` (pending, delivered, requeued), `thread.queuePaused`/
    `thread.queueResumed`, and `session.updated` (stores the native conversation id). Migration 3
    adds `threads.queue_paused`, `runs.recoveries`, `messages.steer`, `thread_sessions` and
    `processes`.
49. **Queue order is creation time.** A steer that the turn ended before reading goes back into
    the queue with its original creation time, so it runs before messages sent after it. Ordinals
    stay the display order.
50. **The queue pauses after a Stop (when work is queued) and after a recovery.** A new message or
    "resume queue" resumes it, and the earliest queued run starts first.
51. **Steer:** the replay provider supports it; Claude declares `steer: false` until the SDK's
    read confirmation (`user_message_uuids`) is verified live (05 rule 1).
52. **Process containment.** Node cannot create Windows job objects, so: every spawn is recorded
    durably (`processes`: pid and spawn time); tree kill uses `taskkill /T /F` on Windows and
    process groups (`detached`) on POSIX; boot reaps recorded processes only when their OS start
    time matches the recorded spawn time within 10 s (pid reuse); and agents exit when their stdin
    pipe closes. An agent that ignores a closed pipe outlives a crashed server until the next boot
    reaps it.
53. **Liveness defaults:** 90 s of silence (10 min while a tool runs) or 8 s without a Stop being
    acknowledged adds a notice with Force stop. A Stop waits up to 10 s for the provider's
    turn-started signal. Waiting on an ask is not silence.
54. **Reconnect:** more than 500 events since the client's last sequence returns a fresh `reset`
    snapshot instead of a replay. The client probes with `ping`/`pong` on window focus, visibility
    and `online`, and replaces the socket only when no `pong` arrives within 5 s.
55. **Slow viewers:** above 4 MB buffered, live deltas are dropped per item and a `resync-item`
    marker precedes the next delta. The client then shows persisted text until it catches up. Item
    text is append-only, so nothing reorders.
56. **History paging** is a `history.page` service call over the WebSocket (20 runs per page). The
    HTTP endpoint from spec 08 is deferred until remote clients need it.
57. **Graceful shutdown** settles live runs as `interrupted` (`run.abandon`, spec 11), so the next
    boot does not continue them.
58. **Retired jobs:** after a crash, `turn-interrupt`, `turn-steer` and `ask-respond` jobs that
    were running are retired, because their target process is gone. `turn-start` returns to
    pending (it is idempotent).
59. **Crash drills:** `CODEFORGE_REPLAY_PROCESS=1` backs each replay session with a real agent
    process (plus a grandchild), and `CODEFORGE_REPLAY_TAG` tags them on the command line. The e2e
    crash suite kills the real server and agents and polls OS process state with a bound — the one
    sanctioned exception to "no sleeps or polling" in tests.
60. **Not in M3:** idle-stopping sessions and `pendingBackgroundWork` (with wake runs, M5); a
    "fix path" action for `workspace_missing` (M4 project settings); per-stream gap detection
    (one ordered socket, and server-side drops always send `resync-item`); conversation resume
    failure handoff (05 rule 15, M5).

## M4 — Workspace (2026-12-06)

61. **A run ends in its terminal status when the provider turn ends; `checkpointState` holds the
    rest.** Spec 03 says the run stays `waiting` until its checkpoint commits. Instead the run
    settles (terminal states stay final) and a `checkpoint-capture` job goes into the thread's lane
    ahead of the next `turn-start`, so the queue waits for the capture (or its 60 s deadline)
    exactly as required. Commands that rewrite the workspace (`checkpoint.rollback`,
    `checkpoint.restoreFiles`) reject with `checkpoint_pending` while any capture is pending.
62. **Capture technique:** a temporary index seeded from the real index (stat data reused),
    `ls-files --modified --others --exclude-standard` scoped to the project folder with literal
    pathspecs, `update-index --add --remove --stdin` (no pathspec magic), `write-tree`,
    `commit-tree --no-gpg-sign` with a fixed CodeForge author, and a hidden ref
    `refs/codeforge/checkpoints/<thread>/<checkpoint>`. Files over 10 MB, unreadable files and
    untracked nested repositories are skipped and recorded. Every git call passes
    `core.longpaths=true` and `core.quotepath=false`, no prompts, a timeout and an output cap.
    Git calls are short-lived and are not recorded in the process registry (decision 52).
63. **Restore** diffs the folder's current snapshot against the target tree, deletes what the
    target lacks (pruning empty folders), and writes the rest with `read-tree` + `checkout-index`
    on a temporary index, so filters and line endings apply and the user's index is never touched.
    A change to a gitlink blocks the restore with `submodule_changes`.
64. **The checkpoint chain:** each checkpoint's parent is the thread's _head_ checkpoint (the state
    the folder is known to match: the latest capture or restore). A run's diff is its checkpoint
    against that parent; the thread's diff is baseline → head; "uncommitted" is head → a fresh
    snapshot. Edits made between runs therefore appear in the next run's diff.
65. **One root per thread.** Multi-root checkpoints (spec 07) wait until a thread can span more
    than one repository. A project inside a larger repository is handled: everything is scoped to
    the project's prefix, and files outside it are never touched.
66. **Not a git repository:** checkpoints are recorded as `unavailable` (not an error); runs work
    normally, and rollback and diffs say checkpoints need git.
67. **Rollback order** (spec 07): every refusal is checked first (active or queued run, pending
    capture, another thread running in the same folder, provider capability, files edited after
    the head checkpoint unless confirmed, submodule changes); then the live session is ended, then
    the provider rolls back its conversation, then files are restored. If the provider fails,
    nothing changed. If the files fail after the provider succeeded, the runs are still hidden and
    an error notice says the files were not restored. The `run.rolledBack` run ids are fixed when
    the command is decided, so a message sent during the rollback is never hidden.
68. **Conversation rollback is addressed absolutely.** Adapters report `nativeTurnRef` at each
    turn's end. Replay: `<conversation>#<messages kept>`. Claude: `<session id>/<last main-chain
    entry uuid>`, rolled back with the SDK's `forkSession(upToMessageId)`, which writes a new
    transcript and leaves the original intact. A fork renumbers entries, so each ref names its own
    transcript. Rolling back before the first run clears the stored session (a fresh
    conversation). Verified without tokens by forking a copied transcript in a temporary
    `CLAUDE_CONFIG_DIR`; a live S31 walk with Claude is still to do. `forkSession` runs in the
    server process and uses its `CLAUDE_CONFIG_DIR`; per-instance homes come with M5.
69. **The replay provider gained `/edit <files>`** (writes files, confined to the session's folder)
    **and `/recall`** (lists the conversation's earlier messages), and declares
    `rollback: "conversation"`. Tests can override its capabilities (S32).
70. **Worktree threads:** `thread.create` takes a binding; a `worktree-create` job in the thread's
    lane creates `<parent>/<project>.worktrees/<branch>` on a new branch before any turn (prune
    first, for stale entries). A failed worktree fails the thread's runs with `worktree_failed`.
    `thread.delete` removes the thread from views (`deleted_at`), retires its queued jobs, kills
    its terminals, deletes its checkpoint refs, and removes the worktree only when asked and no
    other thread (archived included) uses it. Uncommitted changes are refused in a server
    preflight with `dirty_worktree` and the file list (deciders do no I/O); `git worktree remove`
    without `--force` is the final guard.
71. **Command preflight:** the server may refuse a client command after I/O checks, before it
    reaches the engine (`project.create` path checks, `thread.delete` dirty worktrees). A refusal
    carries `details` (for example the files) and has no receipt, so a retry is checked again.
72. **Service calls are asynchronous** and their errors carry `code`, `message` and `details`
    (`ServiceCallError` on the client). Methods and scopes are listed in `contracts/services.ts`;
    scopes are enforced with pairing in M6.
73. **Git status is fetched, not streamed:** the thread header refetches on checkpoint and restore
    events, after git actions and on reload; identical concurrent calls are coalesced. File-watch
    invalidation and status streaming are deferred until a client needs them live (M7 polish).
74. **Commit messages** are generated deterministically from the staged files ("Update 3 files"
    plus a list) when the user leaves the message empty. Provider-generated messages (a maintenance
    job on the thread's provider) come with M5's provider catalog.
75. **Hooks (S39):** active hooks (not `.sample`) are hashed (SHA-256 over names and contents) and
    approvals are stored per repository (`hook_approvals`, keyed by the real common git dir). A
    commit or push from a thread below full access runs with `core.hooksPath` pointed at an empty
    folder unless the current digest is approved; the check runs just before the git call. A
    notice says hooks were skipped and offers the review dialog.
76. **GitHub** goes through the user's `gh` (no tokens stored): availability and sign-in are
    checked passively; `gh pr create` and `gh pr view --json` give the PR and a checks summary.
    Push errors map to `auth_required` / `push_rejected`. Other hosts plug in behind the same calls
    later.
77. **Terminals:** `@lydell/node-pty` loaded lazily in the server only; PowerShell on Windows, the
    login shell elsewhere; 256 KB scrollback ring per terminal; output coalesced in 12 ms windows;
    each shell recorded in the process registry (kind `terminal`) and killed on shutdown or thread
    delete. A terminal stream sends the scrollback first (`reset`) and the client resubscribes after
    every reconnect. xterm is code-split so the main bundle does not carry it.
78. **Files:** listing hides `.git` and flags heavy folders (`node_modules`, `dist`, …) as not
    expanded; reads detect binary by NUL bytes in the first 8 KB and cap at 1 MB; name search uses
    `git ls-files` (ignore rules respected) or a bounded walk; content search uses ripgrep when
    present, else a built-in scan. Every path from a client goes through `resolveInside`
    (lexical check, then realpath of the deepest existing ancestor), so `..`, other drives,
    absolute paths elsewhere and symlinks or junctions out of the root are all
    `path_outside_project` (S37).
79. **Not in M4:** project actions (S38, M7); open-in-editor; split diff view, line comments and
    virtualized diffs; terminal split groups, rename UI and link detection; per-thread panel state
    persistence; a checkpoint GC job on project removal (refs are removed on thread delete); the
    compaction boundary check for rollback; live walks of S31 (Claude) and S35 (GitHub). Admin
    reads outside project roots wait for scopes (M6).

## M5 — Second provider and accounts (2026-12-06)

80. **Accounts are stored, event-sourced data** (`provider_instances`, `instance.*` events). The
    first boot seeds Claude Code, Codex and Replay with fixed ids (threads from before M5 stay
    bound); an account the user removes is never seeded again.
81. **Health, sign-in and models come from passive checks**, recorded through internal commands
    (`instance.health/auth/catalog`; unchanged results add no events). CLI detection runs at boot
    and when an account changes. Sign-in: `claude auth status --json` (it writes a stub
    `.claude.json` into a new, empty home), and for Codex a short-lived `app-server` with only the
    handshake, `account/read {refreshToken:false}` and `model/list` — no thread, so no tool
    servers, hooks or logins (05 rule 4). These run after the server listens, and on "Check
    sign-in" / "Refresh models".
82. **Account isolation:** `CLAUDE_CONFIG_DIR` and `CODEX_HOME` are stripped from the server's
    environment; each account sets only its own. An account without a folder uses the CLI's
    default home. New accounts are offered `~/.<cli default>-<name>`, never a folder that exists.
83. **Codex adapter:** one `app-server` process per thread session (not shared, so one stuck
    thread cannot block another); the native `codex.exe` is found behind npm's `.cmd` shim. The
    JSON-RPC client times out every request, rejects all pending ones when the process exits, and
    skips unknown or malformed messages. Types are a narrow hand-written subset checked against the
    schema the installed CLI generates (`codex app-server generate-ts`, 0.174.0).
84. **Codex modes (the open product decision from M3, decided here):** supervised =
    `read-only` + `untrusted`, auto-edit = `workspace-write` + `untrusted`, full access =
    `danger-full-access` + `never`. Codex enforces all three itself, so none is emulated (05
    rule 2), but supervised and auto-edit are not exact: Codex runs commands it judges read-only
    without asking. The mode picker's tooltip says so. The strict alternative is offering Codex
    full access only.
85. **Codex rollback is `thread/fork` through the kept turn** (`lastTurnId`, inclusive); turn
    refs are `<thread id>/<turn id>`. Verified live: after two turns (ALPHA, BETA) the fork held
    only ALPHA and the original was unchanged. Steering stays off: `turn/steer` exists, but the
    agent reading the message is not confirmed yet (05 rule 1).
86. **Live Codex check:** two tiny turns (the cheapest model, low effort, read-only, a scratch
    folder) confirmed the turn, item, delta, usage and completion mapping, and the fork. Unit tests
    use frames shaped by the generated schema; a recorded raw Codex fixture is still to do.
87. **Model selection** is per thread (`model` or null for the provider's default — "default" is
    never sent, `effort` or null). Catalogs: Claude from the bundled manifest (the `opus`, `sonnet`,
    `haiku` aliases; no effort choice yet, because the SDK takes effort only when a session
    starts); Codex from `model/list`. Model and mode apply from the next turn without a new
    session (Claude `setModel`/`setPermissionMode`, Codex per-turn overrides); entering or leaving
    full access reopens the session, resumed.
88. **Context meter:** adapters report `usage-updated` → `thread.contextUpdated`. Claude: the
    latest assistant message's tokens (input, cache and output) and `modelUsage.contextWindow`;
    Codex: `tokenUsage.last.totalTokens` and `modelContextWindow`. The compaction tick and
    usage-limit meters are not built yet.
89. **Switching a thread's account (S42):** only when idle. The same kind and the same home share
    one history store, so the native conversation continues; otherwise the next turn starts a
    fresh conversation whose first message carries a bounded summary of the thread (the latest 40
    messages, at most 12,000 characters), and the UI warns first. The old account's session ends.
    A stored mode the account does not offer runs as supervised (S43).
90. **Bug found in the browser:** a listener that committed a command while events were being
    published (the server reacting to a new account) delivered a later event to subscribers before
    an earlier one, and the client skipped the earlier one. The engine's emitter now queues nested
    emits, so every subscriber sees sequence order.
91. **Setup terminals (S41)** run in the server's home with the account's environment and the
    login command typed but not run (`claude auth login`, `codex login`). Their scrollback is
    discarded when the dialog closes; sign-in is checked again when the shell exits and when the
    dialog closes. Terminals may now belong to no thread.
92. **Not in M5:** a per-client default-account picker (the "+" menu lists every account instead,
    and the server default is the first available Claude, then Codex); project default accounts;
    per-account binary path, environment allowlist and accent color; usage-limit pauses until the
    reset time (05 rule 17); Claude effort levels; the context handoff when a conversation can no
    longer be resumed (Codex starts fresh without a summary); provider side calls for titles and
    commit messages (rule 20); the tool-server retry (rule 21); S40 walked with two real Claude
    sign-ins.

## M6 — Desktop and remote (2026-12-06)

93. **Every client authenticates** (08). Devices live in `devices` (tokens stored as SHA-256
    hashes) and `pairings` (code hashes, expiry, single use). This state is kept out of the event
    log, so tokens and codes never reach it, and device management is a set of admin service
    calls (`device.list/createPairing/cancelPairing/setScopes/revoke`) rather than domain
    commands; every change is logged without secrets.
94. **Local sign-in:** each server start rotates the token of one local device ("This
    computer", all scopes, full-access ceiling). The desktop shell reads it from the server's
    stdout pipe (`--ready-json`) and hands it to the renderer through the preload bridge; it never
    appears in arguments or files. Headless `serve` prints a one-time sign-in link instead (a
    10-minute pairing with full access), and `pair` prints another while the server runs, by
    writing the offer straight to the database.
95. **Sockets need tickets:** `POST /api/ticket` with the device token returns a single-use ticket
    valid for 30 seconds, presented as `/ws?ticket=…`. Revocation closes the device's sockets at
    once (S51, measured under one second); a revocation made from the CLI is caught by a 5-second
    sweep, and every call re-reads the device, so scope changes apply on the next call.
96. **Scopes and the mode ceiling are checked on every command, service call and subscription**
    (`commandScopes`, `serviceScopes`). The ceiling applies to `run.send`, `run.steer`,
    `run.retry`, `run.resumeQueue` and `ask.respond` (against the thread's effective mode), and
    to raising a thread's mode. Stop is always allowed. The UI hides controls a device lacks.
97. **Pairing:** 10-character codes from an unambiguous alphabet, at most 10 minutes, single use
    even under a race, 5 failures per minute per address then a one-minute lockout. The link
    carries the code in the fragment and the page removes it from the address bar and history. A
    QR code (`qrcode-generator`) encodes the first link. Grants can only narrow: a device can only
    grant scopes and a ceiling it holds.
98. **LAN access:** never by default. `serve` refuses a non-loopback bind unless `--allow-lan`
    (or `CODEFORGE_ALLOW_LAN=1`) and then warns; the desktop's "Allow remote access" asks first,
    binds `0.0.0.0:4319` and relaunches. TLS (user certificates) is not built yet, so remote access
    is plain HTTP with a visible warning (08 allows a warned opt-in).
99. **Origin checks:** API POSTs and socket upgrades accept the page's own origin (whichever
    address of the server served it), the loopback names, and the dev server; requests without an
    Origin (tools) pass. The served page gets a strict CSP.
100. **Desktop shell (`packages/desktop`):** Electron 45 main process (bundled with esbuild),
     context isolation, sandbox, no Node in renderers, a typed preload (`getToken`, `notify`,
     `onDeepLink`, `restartServer`, `openLogs`), navigation pinned to the server's origin,
     external links to the system browser, permissions denied except notifications. The server
     runs as a child on Electron's Node (`ELECTRON_RUN_AS_NODE`), exits when its stdin closes,
     and is restarted on crash with backoff (1 s doubling to 30 s); five crashes in two minutes
     show an error screen with "Restart server" and "View logs". Quit closes the pipe (runs settle
     as interrupted), then force-kills after 10 s. The server picks a free port unless remote
     access is on, so the app never collides with another CodeForge.
101. **Single instance and deep links:** a second launch focuses the first and passes
     `codeforge://thread/<id>`; the installer registers the protocol. Notifications (needs input,
     finished, failed) come from the renderer for threads not on screen: native through the shell,
     or browser notifications after the user allows them.
102. **Packaging:** the server is one minified ESM file (1.9 MB) with a `createRequire` banner;
     the PTY platform package ships as `resources/server/pty` (electron-builder drops folders
     named `node_modules` from extra resources, which would have silently broken terminals). The
     server disables asar handling on Electron's Node (11, process traps). Result: **108.9 MB
     installer, 313.9 MB unpacked, 43 files** (budget 130 MB / 360 MB / 60), enforced by
     `scripts/budget.ts` in `pnpm dist`. Per-user NSIS one-click install into
     `%LOCALAPPDATA%\Programs\codeforge`, unsigned.
103. **Smoke test:** `CodeForge.exe --smoke` runs the server on a temporary data directory with
     only the replay provider, signs in as the local device, creates a project and a replay
     thread, runs it to completion, opens and closes a terminal (native module), opens the
     window and waits until it shows "Connected" (preload bridge, token, CSP), then quits.
     `pnpm --filter @codeforge/desktop smoke` installs the built installer silently, runs that,
     checks no process is left in the install folder, and uninstalls. CI runs both on Windows.
104. **Not in M6:** auto-update (needs a signed build and a hosted release feed); code signing
     (needs certificates in CI secrets); TLS for remote access; secure storage (the desktop holds
     no secrets yet: its token is per start); macOS and Linux builds (M7); the login-shell PATH
     probe (Windows GUI apps inherit PATH; matters on macOS); tray icon; an HTTP history endpoint
     for remote clients; S50 walked with a real phone (simulated with a second browser origin and
     in e2e).

## Deferred items closed (2026-12-07)

The items earlier milestones left open, except those that need resources this machine does not
have (signing certificates, a release feed, a phone, a second Claude sign-in, macOS and Linux).

105. **Attachments (S18):** uploads stream to `POST /api/attachments` (run scope), are checked by
     type and size from the declared length and again while the bytes arrive, and are stored once
     per content hash under `<data>/attachments`, never in a project (05 rule 12). A file belongs
     to one message. Images reach the page through signed URLs that last ten minutes and are
     bound to the file's content; everything is served `nosniff` with a sandboxing CSP. Claude
     gets images inline and other files as paths; Codex gets `localImage` items; the replay
     provider names what it received. Unused uploads are swept after a day. Migration 7.
106. **Usage limits (S17, 05 rule 17):** a limited run fails with its reset time, shown in local
     time; Retry stays off until then and nothing retries on its own. "Retry when it resets"
     schedules a job a few seconds past the reset (its own lane, so the thread is not blocked);
     "Don't wait" cancels it, and the schedule survives a restart. Adapters report usage windows
     (`limits-updated`: Codex `account/rateLimits/updated`, Claude `rate_limit_event`), shown as
     meters in the thread header and on the account, amber at 20% left and red at 10%; a window
     whose reset has passed is never shown. Replay `/limit N` hits a limit that resets in N seconds.
     Migration 8.
107. **Lost conversations (05 rule 15):** when the stored conversation is certainly gone (Codex
     "not found", a missing Claude transcript, a replay provider that restarted) the session opens
     a new one, the old reference is dropped, a notice says so, and the turn carries a bounded
     summary of the thread. A failure to read the transcript folder rejects instead, keeping the
     reference for a later try. Claude's transcript check and rollback forks now point the SDK at
     the account's own config folder (they used the server's before).
108. **Claude effort:** Opus and Sonnet offer low to max; the choice applies at the next turn
     through `applyFlagSettings` without a new session (the CLI lowers a level a model does not
     take). A newer bundled manifest replaces an older bundled copy at startup.
109. **Subagents (05 rule 14):** a subagent's own messages become items with `parentItemId`,
     collapsed under the subagent's card once it is done. They never end the turn, move the
     rollback point, classify the run's failure, or count toward the context meter. Asks raised
     inside a subagent are not labelled with its name yet. Replay `/agent` shows one. Migration 9.
110. **Titles and side calls (05 rule 20):** the first message names the thread at once (first
     line, no markdown, about 60 characters); a `thread-title` job, off the thread's lane, then
     asks the account for a short title with a one-shot call (Claude: haiku, no tools, hooks,
     plugins, tool servers or saved transcript). Generated titles never replace one the user set.
     The commit dialog's Suggest asks the same way, from the file list and a 12 KB diff, and
     falls back to listing the files. Codex has no one-shot call yet, so it keeps the fallbacks.
     Server settings live in a `settings` table; Settings › General switches both off.
     Migration 10.
111. **Account options and defaults (05):** each account may name its CLI (probed once per path;
     sign-in runs through it), an environment allowlist (only the system's essentials and the
     listed names, `*` for a prefix, reach the CLI), and an accent color. A project may name its
     default account; otherwise each browser's "New threads use" choice applies, "same as the
     open thread" by default. Migration 11.
112. **Workspace:** diffs show line numbers, unified or side by side; clicking a line number adds
     a review comment, and "Add to message" puts them in the message box. "Open in editor" (file
     preview, diff, and `file:line` in terminal output) uses `CODEFORGE_EDITOR` or the first of
     VS Code, Cursor, VSCodium or Windsurf on the PATH. Terminal tabs rename on double-click; URLs
     and `file:line` paths in output are links. Panels are remembered per thread. Removing a
     project removes its threads' checkpoint refs. "Fix path" points a moved project at its new
     folder (rule 16: its threads then start a new conversation with a summary). A rollback that
     would undo a compaction is refused unless the account can rewind past one (Claude can;
     Codex is not verified).
113. **Infrastructure:** `--tls-cert`/`--tls-key` (or `CODEFORGE_TLS_CERT`/`_KEY`) serve HTTPS and
     WSS, and a network bind then needs no `--allow-lan`. Older history pages come over
     `GET /api/threads/<id>/history` (read scope). Provider sessions idle past the
     `sessionIdleTimeoutMinutes` setting close and resume on the next turn. The boundary check
     now refuses user-facing text outside the i18n catalog in the web client (12, rule 4). The
     desktop shell probes the login shell's PATH on macOS and Linux (cached, never overwritten by
     a failure) and has a tray menu.
114. **Still open:** code signing and auto-update; macOS and Linux builds; `pendingBackgroundWork`
     and wake runs (S17b needs a real background task to verify against); asks labelled with
     their subagent; a Codex one-shot call; virtualized diffs and terminal split groups; walks of
     S31 (Claude rollback), S35 (GitHub PR), S40 (two Claude sign-ins) and S50 (a real phone); a
     live check of Claude effort changes, subagent nesting and the tray (built and bundled, not
     launched here).

## M7 — Polish and parity (2026-12-07)

115. **Project actions (S38):** global and per-project actions are event-sourced and shared by
     every client (`projectAction.*`, migration 12), global ones listed first. Running one types
     its command into a terminal of the thread, in its worktree or project root, with
     `CODEFORGE_PROJECT_ROOT` (and `CODEFORGE_WORKTREE_PATH`) set; it reuses the terminal it last
     ran in while that shell lives. The server remembers that terminal, so any client can stop it
     (Ctrl+C). Setup actions run when a worktree is ready and on-settle actions when a run ends,
     the project's own over global ones; stop-on-settle actions are interrupted first. Reorder by
     dragging or Alt+Up/Down, applied at once and reverted if refused. `codeforge.json` at the
     root (`{"commands": [...]}` or `{"commands": {name: command}}`) shows read-only rows; Import
     is a service call that creates the action, not a command, because it reads the file.
     Deviation: a project action cannot override a global one by sharing its id (ids are
     generated); remove or reorder instead.
116. **Bug found in the browser:** the shell stream forwarded only project, thread and account
     events, so new actions reached no client until a reload. Action and theme events are now
     shell events; `e2e/projectActions.test.ts` checks a second client sees them in order.
117. **Unread, pin, search:** a thread needs attention when a run settles or an ask opens (the
     engine marks the status change), and is read once a client shows it in a focused window
     (`thread.markRead`, idempotent, never backwards; migration 13). Pinned threads have their own
     sidebar section; the sidebar search matches titles and project names. There is no archive
     filter yet: archived threads are not in the shell snapshot.
118. **Command palette and shortcuts (S71):** one registry of actions (`web/src/commands`)
     drives the palette (Mod+K), the shortcuts and Settings › Keyboard shortcuts. A component
     registers an action while its button would be enabled, so the palette offers exactly the same
     actions. Defaults follow 14; overrides are per browser, with conflicts flagged. Plain-key
     shortcuts never fire while typing. Some browser shortcuts (Ctrl+N, Ctrl+L) cannot be taken
     over in a browser tab; they work in the desktop app.
119. **Themes (S70):** built in: System, Light, Dark. Installed themes are event-sourced and
     shared (migration 14); each browser picks its own. Import reads VS Code theme files (JSON
     with comments) and CodeForge's own `{name, light, dark, customCss}` files: the mode comes
     from the declared type or the background's luminance; the accent is the first focus, button,
     link, badge or progress color with 3:1 contrast; text under 4.5:1 becomes black or white;
     translucent colors are blended; missing tokens come from the built-in theme; light and dark
     files of one theme pair up. Each import is previewed before installing; the palette's
     theme picker previews as the selection moves. The terminal follows the theme.
     Deviations: no install from GitHub and no Claude Code theme plugins (they need a sandboxed
     JavaScript engine to run untrusted code, a new dependency); "Claude Code theme file" in S70
     is read as CodeForge's own format; no background images, thumbnails or shader backgrounds.
120. **Onboarding (S01):** `/onboarding`, shown on the home page while there are no projects: add
     a project, set up a provider (status from passive checks only), start a thread.
121. **i18n and accessibility:** messages support ICU-style plurals; `pnpm i18n` fails on keys the
     server sends that the catalog lacks, on unused keys and on plurals without `other`. The
     built-in palettes meet 4.5:1 for text and 3:1 for controls (four colors adjusted);
     action rows reorder from the keyboard; split diffs mark added and removed lines with signs,
     not color alone. A full screen-reader walk has not been done.
122. **CI:** `pnpm budgets:web` (entry 225 KB gz, all JS 308 KB gz, CSS 6.5 KB gz against 280,
     400 and 12 KB); `pnpm i18n`; a dependency audit; macOS (arm64 dmg) and Linux (AppImage,
     tar.gz, plus a smoke run under xvfb) packaging jobs with provisional payload budgets. None of
     the macOS or Linux jobs has run yet: this machine is Windows.
123. **Security checklist:** `docs/security-checklist.md`; open items are update signature
     verification and code signing (no update feed or certificates yet), and the dependency audit
     has only CI evidence.

## macOS and Linux packaging (2026-12-05)

124. **Both packaging jobs run.** On an arm64 Mac: `pnpm verify` passes, `dist:mac` builds an
     unsigned arm64 dmg (104.5 MB) and the packaged app passes `--smoke` both unpacked and from
     the mounted dmg, leaving no process. Linux ran the CI job's steps in an x64 `node:24-bookworm`
     container (`dist:linux`, then `--smoke` under xvfb): AppImage 95.3 MB, smoke OK. The CI
     macOS job now runs the smoke test too. Sizes and ceilings are in `notes/budgets.md`.
125. **Payload budget followed symbolic links.** On macOS it counted Electron's framework three
     times (`Versions/Current` and the top-level links point into `Versions/A`) and reported
     739 MB unpacked for a 253 MB app. `budget.ts` now uses `lstat`: links count as entries and
     are not followed. The macOS and Linux ceilings are the measured builds plus about 20%.
126. **Test fix, macOS only:** `workspace.test.ts` compared a worktree path from git, which is
     resolved, with a temp folder behind `/var -> /private/var`. The test resolves its temp folder
     first; the product code was right.
127. **Still open for packaging:** code signing and notarization (Gatekeeper will refuse the
     unsigned dmg until it is opened from Finder's context menu), auto-update, app icons (the
     default Electron icon ships), and `desktopName` on Linux so desktops link the window to its
     `.desktop` entry.

## M8 — Extensions: scheduled tasks (2026-12-05)

128. **Order of M8.** The spec lists seven features with no order. Scheduled tasks go first: the
     model already names a "scheduled" author, and it needs only commands and jobs on the
     existing core. The M7 hand walks (S31, S35, S40, S50) were set aside at the user's request.
129. **Scheduled tasks.** A schedule is a prompt, a project, a target (one thread, or a new thread
     each time named after the schedule) and an optional account for new threads. It runs once at
     a time, every N minutes (at least 5), or daily at a wall-clock time on chosen weekdays, in
     the IANA time zone of the browser that saved it. Schedules are event-sourced and shared by
     every client (`schedule.*`, migration 15, one JSON row each like themes). Each planned run
     is a `schedule-due` job due at that time, carrying the time it was planned for; the decider
     drops it when the schedule changed since, as for a usage-limit retry.
130. **A firing is one commit.** `schedule.due` creates the thread if needed and queues the message
     through the same deciders as a user would (author `scheduled`, shown as a chip on the
     message), then records the firing and plans the next run. If the message cannot be sent,
     nothing is created (no empty thread): the reason is stored on the schedule
     (`lastError`) and it keeps going, since an account may be back next time. It turns itself
     off only when its thread or project is gone. A thread that is busy queues the message.
131. **Missed runs.** If the server was off at the planned time, the job is overdue when it boots:
     it runs once, and the next run is planned from now (interval schedules keep their rhythm
     from the last planned run). Missed runs in between are skipped. Turning a schedule back on
     plans from now and does not catch up. Editing only the label, prompt or target keeps the plan.
132. **Daylight saving.** Daily times stay on the wall clock: offsets come from Intl in the
     schedule's zone. A time skipped by the spring change runs just after it (02:30 runs at
     03:30); a time that happens twice runs the first time.
133. **Scopes.** Creating, editing, enabling and deleting need admin, because a schedule sends
     prompts unattended with no one watching; "Run now" needs run. Schedules run only while the
     server runs (the desktop app keeps it running while open; there is no OS-level wake).
134. **Smaller fix:** the add-project field's example path follows the server's platform (it
     showed a Windows path on macOS).

## M8 — Extensions: generic ACP adapter (2026-12-05)

135. **One strict ACP adapter.** `providers-acp` speaks Agent Client Protocol version 1 as
     published at agentclientprotocol.com, with no agent-specific code (05). An agent that answers
     `initialize` with another version is refused with both versions named. The JSON-RPC client
     moved from `providers-codex` to `shared` (`createRpc`), with an option for the
     `"jsonrpc": "2.0"` member that ACP requires and Codex's dialect leaves out.
136. **Known agents are data.** `contracts/src/acp.ts` lists agents with their launch command,
     arguments, install command and docs link, taken from the official ACP registry
     (cdn.agentclientprotocol.com). An account's kind is `acp:<agent id>`, so each agent keeps its
     own history store; `acp:custom` names its own command (`binaryPath`) and arguments
     (`launchArgs`, migration 16). CodeForge does not install agents: it finds the command on the
     PATH or at the path given and shows the install command when it is missing (05 rule 13).
137. **Capabilities come from the agent's advertisement.** A passive handshake (`initialize` only,
     no session) reads them when the account is checked. Resume prefers `session/resume` (no
     replay) over `session/load`; "resource not found" (-32002) means the conversation is gone
     and a fresh one starts with a handoff, and any other failure keeps the reference (05 rule 15).
     Images go inline only when `promptCapabilities.image` is set; other files go as paths. No
     steering, no rollback.
138. **No runtime modes for ACP accounts.** ACP has no permission modes CodeForge could map one to
     one, and emulating them is not allowed (05 rule 2). The agent asks through
     `session/request_permission` when it decides to. The agent's own modes and slash commands
     are not shown yet.
139. **What CodeForge offers the agent.** No file system, terminal or elicitation capabilities
     (the agent uses its own tools); requests for them are refused with -32601, never left
     waiting. No MCP servers are passed. `auth.terminal` is offered: Set up types the agent's
     command plus the method's arguments in a terminal, with the method's variables on the typed
     line where the user reads them. Variables that change what runs or whom it trusts (PATH,
     LD_*, DYLD_*, NODE_OPTIONS, proxies, CA files…) are dropped. Agent-run sign-in
     (`authenticate`) is not called, since it may start a login flow on its own. Sign-in state comes
     from use: a session that opens marks the account signed in, and `auth_required` (-32000)
     marks it as needing sign-in. "Check sign-in" looks for the agent again; what was known stays in
     use until the new answer arrives.
140. **Mapping updates.**
     - Message and thought chunks become text and reasoning items. A new `messageId`, or a tool
       call or plan in between, starts a new item.
     - Tool calls map by ACP's own categories:
       - diffs become file changes;
       - `execute` becomes a command, with the title as the command;
       - `fetch` becomes a web fetch;
       - anything else becomes a tool card.
     - Plans become the todo list.
     - `usage_update` feeds the context meter.
     - The stop reasons `max_tokens`, `max_turn_requests` and `refusal` fail the run with their
       reason.
     - ACP has no error code for quotas, so a quota failure is recognized by its wording, the same
       way for every agent (05 rule 10).
141. **Permissions.** The agent's option ids, names and kinds pass through unchanged (05 rule 3). A
     plain Deny picks the agent's `reject_once`, then `reject_always`. If the agent offered no
     rejection, Deny answers "cancelled". Stop sends `session/cancel` and answers every open
     request as cancelled, as the spec requires.
142. **Models.** These come from the session's `configOptions`: category `model` for the models,
     and `thought_level` for the efforts offered with every model. ACP has no passive model list,
     so the catalog is reported when a session opens. A choice is applied with
     `session/set_config_option` before the next turn, only when the agent offers that value
     (05 rule 7). An agent that uses the unstable `models` field instead shows no model list
     (OpenCode 1.3.9).
143. **`startTurn` returns once the prompt is sent.** The turn's end arrives as the prompt's
     answer. Waiting for it inside `startTurn` blocked the thread's job lane, so answers to
     permission asks never reached the agent. The end-to-end test found this.
144. **Checked with a real agent.** OpenCode 1.3.9 worked through CodeForge for the handshake and
     capabilities, session open, its usage report and Stop. Its turns never finish on this machine
     because its configured default model is missing, which is outside CodeForge.
145. **Not yet.**
     - Windows needs a native executable path, because Node cannot start npm `.cmd` shims without
       a shell.
     - Not built yet:
       - the agent's own modes and commands;
       - passing MCP servers to the agent;
       - session list and fork;
       - CodeForge-side file system and terminal for agents;
       - agent-run sign-in.
     - CodeForge injects no text into ACP agents beyond the existing attachment list. The size
       budget for injected text (12) starts with MCP tools.

### Checked with Claude Agent over ACP

146. **Checked with a real agent: Claude Agent 0.115.0** (`@agentclientprotocol/claude-agent-acp`,
     signed in through the existing Claude account).
     - Full turns finish.
     - Commands and their output show.
     - The model list fills in, and so does the 1M context meter.
     - In Manual mode the agent's own permission request shows as an approval card with its
       three options and the diff. No reached it as its `reject` option, and the agent said it
       did not write the file.
147. **The agent's own modes.** ACP session modes pass through as the agent defines them:
     - They come from the `mode` config option, or from the older `modes` state with
       `session/set_mode` for agents that send only that.
     - Ids are the agent's own (05 rule 3), so Claude Agent's `default` ("Manual") is a real mode,
       not a label.
     - The thread stores the choice as `modelSelection.agentMode`. It is applied before each turn,
       like the model.
     - If the mode cannot be set, the turn fails rather than run in another mode.
     - The Mode picker names the agent's default: Claude Agent starts sessions in the user's
       `defaultMode`, here "Bypass permissions". Before this, nothing in CodeForge said so.
     - These are not CodeForge's runtime modes, which ACP accounts still do not offer (05 rule 2):
       the agent enforces its own.
     - Stored selections and catalogs from before this have no modes, and read as none.
148. **Clearing a choice restores the session's starting value.** Clearing the model, effort or
     mode used to leave the earlier choice in place for the rest of the session. Now it is set
     back to what the session opened with.
149. **The catalog comes from new sessions only.** A new session's values are the agent's defaults.
     A resumed session's values include the user's own choices, so they would mark the wrong
     default. An agent's `default` model or effort entry is dropped, because CodeForge's own
     Default stands for it, and the decider refuses "default" as a model id (05 rule 6).
150. **Markdown fences.** ACP text content may be Markdown. Claude Agent wraps tool output and
     errors in a single fenced block, which showed as literal backticks. Tool text that is exactly
     one fenced block is unwrapped, the same way for every agent. Anything else is kept as sent.

## M8 — Extensions: other Git hosts

151. **Hosts behind one interface** (07: "hosting-specific code behind a small interface"). The
     GitHub code moved out of the git service into `server/src/services/gitHosts.ts`. A host is
     its CLI, a sign-in check for a host name, reading the current branch's request, and opening
     one. GitHub uses `gh`. **GitLab** is new and uses `glab`, the official GitLab CLI, through the
     user's own sign-in, the same as `gh`. CodeForge stores no tokens.
152. **Which host.**
     - The host comes from the origin remote's host name: https, ssh and scp-like forms.
     - A name with a `github` or `gitlab` label decides it. That covers github.com, gitlab.com and
       the usual self-hosted names.
     - For any other name, CodeForge asks each installed CLI whether it is signed in to that name
       (`auth status --hostname`), and the first that is wins. This check is passive.
     - Otherwise, and for local-path remotes, the remote is `unsupported`. The PR button is then
       disabled and says why.
     - `PullRequestStatus` now carries the host `kind`. `gh_missing` became `cli_missing`.
     - Bitbucket and Gitea/Forgejo are not supported: Bitbucket has no official CLI, and `tea`
       has no stable JSON output for the current branch's request.
153. **GitLab specifics.**
     - `glab mr view --output json` gives the request. Its single `head_pipeline` status counts as
       one check.
     - States read the same for every host: `opened` becomes OPEN.
     - Requests are opened with `glab mr create --title --description --yes`, plus
       `--target-branch` and `--draft` when asked.
     - A description of exactly `-` would open an editor, so it is sent empty.
     - `GLAB_NO_PROMPT`, `GLAB_CHECK_UPDATE=false` and `GLAB_NO_MINDER_PROMPT` keep it from
       prompting.
     - The UI says "Create MR", "MR !12", and `glab auth login`. Notices use their own keys
       (`notice.mrCreated` and others).
154. **Checked.**
     - Unit and service tests drive both hosts through stand-in CLIs.
     - In the browser, a GitLab remote without `glab` showed a disabled "Create MR" with the
       install hint. An unknown host showed the unsupported hint.
     - A GitHub remote with the real, signed-in `gh` enabled "Create PR", so the `--hostname`
       sign-in check works against the real CLI.
     - `glab` is not installed on this machine, so a real merge request was not opened. Its
       commands follow glab's own documentation.
155. **Built-in preview (M8).**
     - A thread has one preview address (`previewUrl`, migration 17), set with `thread.setPreview`
       and announced by `thread.previewChanged`. Every client of the thread shows the same page.
     - It opens in a Preview tab of the side panel: address bar, Open, Reload, and Open in
       browser. A project action's "open preview on run" sets it, and so will agents' tools.
     - When the address changes the panel opens on it; the user can close it again.
     - Only `http://` and `https://` addresses are accepted, at most 2000 characters. A typed
       address without a scheme gets `http://`.
156. **Preview safety.**
     - The page runs in an iframe with `sandbox` (scripts, forms, popups, modals, downloads,
       and its own origin) and `referrerPolicy="no-referrer"`. Without `allow-top-navigation`
       it cannot move CodeForge's window.
     - CodeForge's own origin is never framed: with `allow-same-origin` it would run with the
       app's permissions. The panel says so and offers the system browser instead.
     - The app's CSP gains `frame-src http: https:`. Everything else in it stays as it was.
     - `localhost` means the machine the browser runs on. When CodeForge is opened from another
       device, a loopback address gets a note that it points at that device, not the server.
       Proxying dev servers through CodeForge is left for later.
157. **Checked.** In the browser a local page loaded in the panel, Reload and the address bar
     worked, and CodeForge's own address showed the refusal note instead of a frame.
158. **CodeForge's tools for agents (M8).**
     - A small MCP server inside the CodeForge server: streamable HTTP, stateless, JSON responses
       only (no event stream, no MCP session id). It answers `initialize`, `ping`, `tools/list`
       and `tools/call`.
     - It listens on `127.0.0.1` on a port of its own, apart from the app's server. That way it
       works whether the app is served over TLS or on other addresses, and it is never reachable
       from the network.
     - The session manager asks the server for a thread's tool server when it opens a session
       and passes it to the adapter (`OpenSessionOptions.toolServer`).
     - Tools: `open_preview` (sets the thread's preview, decision 155), `rename_thread`, and
       `set_theme`.
159. **Theme changes from agents are suggestions.** The theme is each browser's own choice
     (14, client settings). `set_theme` adds a notice to the thread naming the theme, with an
     Apply theme button. Only built-in themes and installed themes are accepted; an unknown one
     gets the list back as the tool's error.
160. **Who can call them.**
     - Each thread gets a random bearer token, held in memory for the server's life. The token
       decides which thread a call acts on and grants nothing else.
     - Requests must come from loopback, with a loopback `Host`, and with no `Origin` header, so
       a web page cannot reach the server through DNS rebinding.
     - The tools only change CodeForge's own view of the thread, so agents may call them without
       asking: Claude gets them in `allowedTools`, and Codex gets them in `enabled_tools`.
     - The token is in the agent's configuration (Claude passes it on its command line), so
       another process of the same user can read it. That only lets it rename or preview that
       thread, which is accepted.
161. **How each provider gets them.**
     - Claude: an `http` entry in `mcpServers`.
     - Codex: a `mcp_servers.codeforge` override in `thread/start` and `thread/resume` `config`,
       with `http_headers`. The user's own servers stay.
     - ACP: an `http` entry in `session/new`, `session/resume` and `session/load`, only for
       agents that advertise `mcpCapabilities.http`. Other agents get none, since CodeForge does
       not run a stdio bridge.
     - The replay provider does not use them.
162. **Budget.** The injected text (instructions plus the tool list) is 817 bytes. A test holds
     it at 1 KB (12); growing it needs a reviewed bump.
163. **Checked.**
     - Real Codex 0.173 (`mcpServerStatus/list`) connected with the bearer header, listed the
       three tools and called `open_preview`.
     - Real Claude Code (via the SDK) connected and listed them.
     - In the app, a Claude Agent (ACP) thread called `open_preview` and the panel opened on the
       page. It then called `rename_thread` and `set_theme`, and Apply switched the theme.
164. **Tailscale and SSH helpers (M8).**
     - The Devices page has a "Reach CodeForge from other devices" section, with Tailscale and
       an SSH tunnel. It shows their state and the commands to run, with Copy buttons.
     - CodeForge never runs `tailscale serve`, `tailscale up` or `ssh` itself: they change the
       user's network, so the user runs them. `server.remoteAccess` (admin) only reads state.
     - Tailscale: `tailscale status --json` gives the state (missing, stopped, running), the
       MagicDNS name and the tailnet IPs. The CLI is looked up on PATH, then inside the macOS
       app.
     - When it runs, the section offers `tailscale serve --bg http://127.0.0.1:<port>`. That puts
       the loopback server on the tailnet with a real HTTPS certificate, which meets 08's rule
       for non-loopback access (TLS by a tunnel). A TLS server is served as `https+insecure`.
     - SSH: the section offers `ssh -N -L <port>:127.0.0.1:<port> user@host`. It warns when
       nothing on this computer accepts SSH, with the macOS setting to turn on.
165. **Tailscale Serve and pairing.**
     - `tailscale serve status --json` is read for a web handler that proxies to this port on
       loopback. Its HTTPS address comes first in pairing links, and an offer with it is not
       "this computer only".
     - Pages served from that address are the app's own, so their origin is allowed, as last
       seen (rechecked at most every 5 seconds and at startup).
     - Requests through Serve or a tunnel arrive from loopback. That grants nothing: every
       device still pairs with a code (08).
     - Clipboard writes fail on plain-HTTP network addresses, so Copy then selects the command.
166. **Checked.**
     - An e2e test runs the real server with a stand-in `tailscale`: a Serve address in pairing
       links, its origin allowed and another refused, the missing and stopped states, and SSH
       found by a listening port.
     - In the browser, this computer (no Tailscale, no SSH server) showed the install link and
       the SSH warning and command. Copy fell back to selecting the text when the clipboard was
       refused.
     - Tailscale is not installed here, so the commands follow Tailscale's documentation and
       were not run against a real tailnet.
167. **More languages (M8): Spanish.**
     - English stays the source catalog (`en.ts`) and defines the keys. Spanish (`es.ts`) is
       typed as `Record<MessageKey, string>`, so a missing or extra key fails the typecheck.
     - The language is a client setting, like the theme: "Match this browser" (the default)
       picks the first of `navigator.languages` that CodeForge has, else English. A Language
       choice in Appearance overrides it for this browser.
     - Changing it saves the choice and reloads the page, rather than re-rendering every label
       live. `t()` stays a plain function, and nothing caches stale text.
     - Non-English catalogs load on demand before the first render, as their own chunk (Spanish
       is 12 KB gzipped), so English users download nothing more. A catalog that fails to load
       leaves the app in English. `<html lang>` follows the language.
     - Plurals use the language's own `Intl.PluralRules`. A case the message lacks (Spanish
       "many") falls back to `other`.
     - Server notices are already catalog keys, so they appear in the reader's language. The
       agent's own text and the desktop shell's native menus are not translated.
168. **Catalog checks for every language.**
     - `pnpm i18n` now compares each translated catalog with English: the same keys, the same
       placeholders in each message, plurals on the same variables, and an `other` case in each.
     - Catalog files no longer count as code that uses keys.
169. **Checked.**
     - In the browser, choosing Español in Appearance reloaded the app in Spanish: sidebar,
       thread page, panels and a server notice. Going back to "Match this browser" returned it
       to English.
     - Unit tests cover language resolution, Spanish plurals and the catalog comparison.
170. **Twingate next to Tailscale and SSH.**
     - The Devices page offers Tailscale, Twingate and an SSH tunnel side by side, and the intro
       says to use whichever the user already has.
     - Twingate gets guidance only, no detection: its client and Connector have no local CLI that
       says whether this computer is a Resource.
     - Twingate's Connector reaches this computer over the network, so the card asks for network
       listening first (remote access in the desktop app, or `--host 0.0.0.0 --allow-lan`). With
       it on, the card lists this computer's IPv4 addresses (new `lanAddresses` in
       `server.remoteAccess`) and host name for the Resource, and warns off 127.0.0.1 and
       localhost, which Twingate clients take to mean their own device.
     - No change to the origin check: a page is accepted when its origin matches the address it
       was reached on, which holds through Twingate.
171. **`pnpm i18n` on Windows.**
     - The catalog check imported catalogs by file path; Node's ESM loader on Windows reads
       `D:\…` as a URL scheme and refused it, failing CI's Windows job. It now imports by
       `file://` URL.
172. **Checked.**
     - In the browser, the Devices page showed the Twingate card in both states: the network-off
       warning on a loopback server, and the addresses, pairing link and plain-HTTP note with
       `--host 0.0.0.0 --allow-lan`. The pairing page loaded on the LAN address.
     - `e2e/src/remote.test.ts` checks that `lanAddresses` holds only non-loopback IPv4 addresses.
173. **macOS window without a title bar.**
     - On macOS the desktop window hides its title bar (`titleBarStyle: "hiddenInset"`). The
       page fills the window, and the close, minimize and full-screen buttons sit in the app's
       top bar, like other agent apps on the Mac. Windows and Linux keep their usual frames.
     - The top bar moves the window (`-webkit-app-region: drag`, so a double-click zooms) and
       leaves 88px at the left for the buttons; its links, buttons and chips stay clickable.
       In full screen macOS hides the buttons, so the shell tells the page and the room goes.
     - Screens without the top bar (sign-in, pairing) and the shell's splash and error pages
       get a 40px strip that moves the window.
     - The preload bridge gains `insetTitleBar` and `onFullScreen`; a browser sees neither, so
       CodeForge in a browser is unchanged.
174. **Checked.**
     - In the installed macOS app: the buttons line up with the top bar, a real drag on the bar
       moved the window, a real click on a bar link opened its page, and in full screen the
       buttons hid and the top bar's left room went away. The smoke test passed.
175. **Add a project by picking its folder.**
     - Add project opens a dialog that browses folders on the machine the server runs on,
       starting at the home folder: click into a folder, go Up or Home, type or paste a path,
       pick a drive on Windows, show hidden folders. It replaces the typed-path form.
     - A new service, `folders.browse` (admin), lists only folder names, never files or their
       contents. An admin can already add any path as a project, so this grants nothing new.
       Unreadable folders say so ("This computer does not let CodeForge read that folder").
     - In the desktop app the dialog also offers the system folder picker (the shell's
       `pickFolder`, Electron's open dialog). The shell's server runs on the same machine, so
       a folder picked there is one the server can open. Browsers have no picker that gives a
       path, so they use the folder browser only.
     - Adding a folder creates the project and opens a new thread in it, ready to chat, with the
       same account a "New thread" would use. A folder that is already a project opens a new
       thread there instead of failing.
176. **Checked.**
     - In the browser: browsed home → Documents, typed a path, added a folder; the project
       appeared and a new thread opened in it. Adding it again opened a second thread there.
     - In the installed macOS app: the dialog offers the system picker, and it opened as a
       sheet and cancelled cleanly.
     - `server/src/services/folders.test.ts` covers folders only, sorting, hidden folders,
       links to folders, the Git flag, the top of a drive and the error cases.
177. **Commands as compact rows.**
     - A command the agent ran is one quiet line: what it was for (the agent's description),
       or the command itself when there is none. Clicking it shows the full command, its output
       and a non-zero exit code. A failed command keeps a small red dot.
     - Commands run back to back fold into one line, "Ran 5 commands", which opens to their rows.
       The agent's reasoning between them goes in the group; its text, asks, notices and other
       items end it. A lone command stays a single row.
     - A running command, and a group holding one, start open so the work in progress is in
       view; the user's own open or close choice then sticks.
     - Approval requests are separate ask cards and keep showing in full.
     - The answer running behind the composer in the user's screenshot was the answer still
       streaming (it stopped mid-word next to "Running"); the timeline ends where the composer
       begins, so nothing was hidden.
178. **Checked.**
     - In the browser with a live agent: one command showed as one line and opened to its
       output; three commands folded into "Ran 3 commands" and opened to three rows; a failing
       command showed its red dot. The timeline's bottom edge meets the settings row.
     - The macOS package builds within budget and passes the smoke test.
179. **App icon.**
     - The icon is the user's own CodeForge "C", taken from the earlier CodeForge project
       (`assets/prod`, whose files still carry the old fork's names). Its `logo.svg` is the
       old fork's "T3" mark and is not used.
     - `packages/desktop/resources/` holds `icon.icns` (built with `iconutil` from the 1024px
       image), `icon.ico` and `icon.png`; electron-builder picks them up as build resources for
       macOS, Windows and Linux. The web app gets the same icon as its favicon and Apple touch
       icon (`packages/web/public/`).
180. **Signed and notarized macOS builds.**
     - `dist:mac:signed` signs with the "Developer ID Application: Invisionnaire LLC" certificate
       in the login keychain, turns on the hardened runtime and notarizes with an App Store
       Connect API key, so the app opens on other Macs without a warning.
     - Credentials never enter the repo: the key comes from `APPLE_API_KEY`, `APPLE_API_KEY_ID`
       and `APPLE_API_ISSUER`, or else from `~/.appstoreconnect/asc-account.env`. The identity
       can be changed with `CODEFORGE_MAC_IDENTITY`.
     - Entitlements are the two V8 needs under the hardened runtime (JIT and unsigned executable
       memory). The terminal's native `pty.node` and `spawn-helper` are signed with the app.
     - Plain `dist:mac`, and CI, stay unsigned (`identity: null`): CI has no certificate, and
       signing on CI would need the certificate and key as repository secrets.
     - Auto-update is still open (`TODO.md`).
181. **Checked.**
     - A signed build notarized on the first try. `codesign --verify --deep --strict` passes,
       Gatekeeper (`spctl`) accepts it as "Notarized Developer ID" from Invisionnaire LLC, and the
       ticket is stapled. `pty.node` and `spawn-helper` carry the hardened-runtime signature.
     - The signed app passes the smoke test (project, run, terminal, clean quit).
     - Signing adds code-signature files: the package holds 85 files against a budget of 90
       (72 unsigned).
182. **Module board.**
     - The thread page's fixed side panel (changes, files, preview) and terminal drawer
       (`10-web-ui.md`) are replaced by a board of modules. Each project has one board; every
       thread in it shows the same board, and the modules follow the open thread. Design:
       `docs/superpowers/specs/2026-12-06-module-board-design.md`.
     - A board is tiles on a fixed 12 × 12 grid. A tile holds one module, or several as tabs.
       Tiles never overlap, and gaps are allowed, so tiles, panes and columns are all ways of
       filling the same grid. The three are offered as starting layouts.
     - The rules live in one function, `boardProblem` (contracts): inside the grid, exactly one
       chat alone in its tile, each module at most once, each tile at least its modules' minimum
       size (`MODULE_SPECS`), no overlaps. The server rejects a board that breaks one
       (`validation_failed`), and the web grid functions check their results with the same rules.
     - Stored as JSON on `projects.board` (migration 18) through `project.setBoard` /
       `project.boardChanged`. Scope `run`, like reordering project actions: it changes how things
       look, not what runs. Null means the default board, which matches the old layout. Last
       write wins across devices.
     - The first modules are the parts that already existed: chat, terminal, changes, files,
       preview, usage limits, context, commands (project actions) and git. Context usage was
       already reported (`ThreadView.context`), so the context gauge is included. A build
       pipeline module is later work.
     - Tiles move only in arrange mode (a toggle, Escape to leave), so selecting text or
       scrolling never drags a tile. Arrange mode works by pointer and by keyboard: arrow keys
       move, Shift and arrow keys resize, and each change is announced.
     - Below 900 px the tiles stack in one column and arranging is off.
     - "Show diff", "open preview" and project actions bring their module's tab forward. When
       the board has no such module, it opens in a temporary drawer with "Add to board".
     - Usage, context and git show in the thread header until they are on the board.

183. **Icons and provider logos.** Text glyphs used as icons (▶ ✓ ⚙ × + ⋯ ▾ ⠿ and the like) are
     replaced by Lucide icons (`lucide-react`, ISC), imported one by one so only the icons used
     ship. Modules carry an icon in `MODULES`, shown on tile titles, tabs and the Add buttons; the
     top navigation, the Arrange button, project actions and back links have icons too. Every
     icon beside text is `aria-hidden`; icon-only buttons keep their labels.
     - Accounts show the logo of the agent they run: the sidebar badge (initials only when two
       enabled accounts share a kind), the thread header chip, the accounts list and the Add
       account form. Logos are inline SVG path data from Lobe Icons (MIT,
       `@lobehub/icons-static-svg` 1.107.0), screened for scripts and external references. They
       are trademarks of their owners and are used only to say which agent an account runs.
     - Claude, Codex, Gemini, GitHub Copilot, Qwen Code, Cline, goose and OpenCode have logos
       (`web/src/icons/ProviderIcon.tsx`). Auggie has no logo in the set, so it, custom ACP agents
       and the replay account get Lucide's Bot.
     - Entry JS grows about 10 KB gzipped (241.7 to 251.6 KB of 280).

184. **A settings page and a quieter top bar.** The top bar keeps Scheduled and Settings only.
     Accounts and Devices move into Settings, which now has its own list in place of the project
     sidebar: General, Accounts, Devices (both admin only), Appearance and Keyboard shortcuts,
     with Back to the page open before. Settings is reachable by every device; the switches on
     General stay admin-only. The paired device's name left the top bar (the Devices page marks
     "This device"), and the connection badge shows only while connecting or offline, or when
     the page is out of date: a live connection needs no badge.

185. **Projects fold in the sidebar.** Threads stay grouped under their project, now indented
     beneath it with a guide line. The project row is a button with a chevron and a folder icon
     that folds the project away; every project starts open, and this browser remembers the ones
     folded (`codeforge.collapsedProjects` in local storage). A folded project shows how many
     threads it holds and still shows the open thread, so the thread on screen never disappears
     from the list. Searching shows every match, folded or not. Previous/next thread keeps the
     full order, folded projects included.

186. **The board stacks below 640 px, not 900.** Decision 182 stacked the tiles, and turned
     arranging off, when the board itself was under 900 px wide. Beside the 280 px project
     sidebar that hid the Arrange button in an ordinary 1100 px window. The cutoff is now 640 px
     of board width: twelve columns are still over 50 px each there, enough for every module's
     minimum size.

187. **In arrange mode a tile is one thing to drag.** A press anywhere on a tile (its body, title
     or tabs) and a drag moves it; dropped on another tile's header it joins it as tabs, as
     before. Nothing inside a module responds while arranging: tabs do not switch, and the
     module's own controls are covered. Only the arrange controls keep their jobs: × removes a
     module and the corner resizes. Dragging a tab out into a tile of its own (decision 182) is
     gone with this: remove the module and add it again instead. Outside arrange mode nothing
     changes.

188. **A tile dropped on another swaps places with it.** The default board fills every cell, so
     a plain move had nowhere to go and every drag was refused. Now a tile dropped onto one other
     tile trades places with it: each takes the other's spot and size, as long as both still meet
     their modules' minimum sizes (`swapTiles`, `swapTarget` in `web/src/board/grid.ts`). The
     ghost shows the spot it will take. Dropping on a tile's header still joins the two as tabs,
     and a drop on empty cells still moves the tile there.

189. **Double-click empty board space to add a module there.** A double-click on the board's
     empty cells, in or out of arrange mode, opens a menu at the pointer listing the modules this
     device may still add (the same list as the arrange bar's Add buttons). The pick lands where
     the user pointed: at its default size starting at that cell if it fits, otherwise the largest
     size down to its minimum that still covers the cell (`addModuleAt` in
     `web/src/board/grid.ts`). With no room there the menu says so and stays open. It needs the
     `run` scope, like arranging; keyboard users have the palette's "Add a module to the board".

190. **One board for every thread.** Decision 182 gave each project its own board. The board is
     now global: every thread in every project shows the same layout, the way themes are shared.
     - Command `board.set` (scope `run`) emits `board.changed`; the board is stored in a one-row
       table `board` (migration 19) and sent in the shell snapshot. No row is the default board.
     - Migration 19 starts the global board as the project board changed last, so a board the
       user already arranged carries over.
     - `project.setBoard` is gone. `project.boardChanged` and `projects.board` stay so stored
       events and old databases still read, but nothing writes them.
     - "Start from" layouts now confirm that every thread will show the new board.

191. **The projects list is a board module.** The sidebar of projects and threads can sit on the
     board as the module "Projects" (`projects`, at least 2 × 4, default 3 × 12, once per board).
     - While the board holds it, thread pages leave out the fixed sidebar, so the board takes the
       full width. Remove the module and the fixed sidebar comes back. Home, Scheduled and Settings
       always keep their own sidebar, since they show no board.
     - The default board and the starting layouts (Tiles, Panes, Columns) put it in a left
       column. A board the user already arranged is not changed: they add it from the Add bar or by
       double-clicking empty space, or pick a starting layout.
     - On a full board a new module joins a tile as a tab; that tile is never the chat or the
       projects list, so the list stays a column of its own.

192. **A project folder that is gone is not reported as missing git.** Starting git in a folder
     that no longer exists fails with `ENOENT`, the same code as a missing git, so the Changes
     panel said "Git is not installed" for a project whose folder had been deleted. `git()` in
     `server/src/workspace/git.ts` now checks the folder when the spawn fails with `ENOENT`: a
     missing folder (or a file in its place) is `workspace_missing` ("The project folder is
     missing"), the code runs already use for it; `git_unavailable` is left for a git that really
     is not on the PATH. No new error code or text.

193. **A tile dropped on several tiles slides across them.** Decision 188 let a tile trade places
     with the one tile it lands on. A full-height column such as the projects list covers two
     tiles wherever it lands on the default board (the chat or the changes tile, and the terminal
     below), so it could neither move nor swap: every drag showed the red ghost.
     - Now a tile that cannot move or swap slides along its row or column: it crosses its
       neighbours and they shift back by its width (or height) into the space it left
       (`slideTile` in `web/src/board/grid.ts`). A neighbour that reaches outside the strip being
       crossed stops the slide, since shifting it would split the layout.
     - The drag picks the axis it mostly follows and the nearest spot on that side the slide
       accepts (`slideTarget`), and the ghost jumps there, as it does for a swap. On the default
       board the projects list goes to the right edge and back.
     - Order of a drop: join as tabs (on a header), plain move, swap, slide, else refused.
     - Arrow keys do the same when the next cell is taken, so the keyboard can move it too.

194. **Three buttons show or hide the left, bottom and right of the board.** The thread header
     has a button for each side, beside Arrange.
     - A side is where a tile is from the chat (`sideOf` in `web/src/board/sides.ts`): wholly
       left of it, wholly right of it, else wholly below it. A tile above the chat is on no side
       and always shows. On the default board that is the projects list, the changes/files/preview
       tile and the terminal. A side with no tiles has its button off.
     - Hiding is per device (`localStorage`, `web/src/board/useSides.ts`), like the sidebar it
       grew out of; the saved board, which every device shares, never changes. The tiles that stay
       grow into the hidden tiles' cells, the chat first (`showBoard`); cells that were already
       empty stay empty. Edits still work on the saved board.
     - Left is the old sidebar toggle (`panel.left`, Mod+B, same stored key): it hides the app's
       fixed sidebar and the board's left side together. Right is `panel.right` (Mod+Alt+B), which
       used to open or close the drawer; the drawer keeps its own close button and `panel.diff`
       still opens it. Bottom is new: `panel.bottom`, Mod+J.
     - Going to a module on a hidden side (the terminal shortcut, a diff link, a preview an agent
       opened) shows that side again. Arrange mode shows the whole board and turns the buttons off.

195. **A tile dragged to the left or right edge snaps there, like a window.** In arrange mode a
     strip along the board's left and right edges (half a column wide, 24 to 64 px) is a snap
     zone (`zoneAt` in `web/src/board/pointer.ts`): its middle half docks the tile against that
     edge at full height, and its top and bottom quarters dock it in that corner at half height
     (`snapTile` in `web/src/board/grid.ts`). The ghost shows where it will land.
     - The tile keeps its width, up to half the board, and takes a narrower one, down to its
       minimum, when only that fits.
     - Room is made in this order: an empty spot is taken as it is; in a corner, tiles that sit
       within the tile's columns keep the other half of the height, so two tiles share a side;
       otherwise the rest of the board gives up that many columns, each time the column whose
       tiles have the most width to spare. An empty column goes first, so a full-height column
       moved across the board leaves every other tile its size.
     - A corner leaves the other half of its strip empty, for a second tile to dock there;
       nothing grows into the tile's columns. Elsewhere the tiles that stay grow into the cells
       the tile left.
     - The zone a drag starts in does not snap until the pointer has left it once, so a small
       drag of a tile already at the edge does not resize it.
     - Order of a drop: snap (at an edge), join as tabs (on a header), plain move, swap, slide
       (decision 193), else refused. Home and End dock the focused tile left or right from the
       keyboard; Shift and the arrow keys then make it half height. There is no top or bottom
       zone: the request was for sides and corners. (Decision 196 adds them.)

196. **Top and bottom snap zones, and the board moves smoothly.**
     - A tile dragged to the top or bottom edge docks there at full width. It keeps its height,
       up to half the board, and the rest gives up that many rows. It is decision 195's rule for
       a side run on the board turned over, rows for columns (`snapTile`), which the square grid
       allows. Page Up and Page Down do it from the keyboard.
     - The bottom zone is half a row deep (24 to 64 px). The top zone is only 12 px, plus
       anything above the board, because tile headers sit just under the top edge and a drop on a
       header joins tabs. In the side strips the corners still win.
     - Nothing on the board animated before: tiles and the drop preview jumped. Now the dragged
       tile follows the pointer, kept inside the board; the preview glides from spot to spot;
       and when the layout changes (a drop, a snap, a key, a hidden side, a starting layout)
       every tile glides to its new place and size in 220 ms, and a new tile fades in
       (`web/src/board/motion.ts`).
     - The grid places tiles and grid placement cannot be transitioned, so a tile is drawn at
       its old box with a transform that runs out (the Web Animations API). The preview is
       placed in cells by the stylesheet instead, so plain transitions move it.
     - A drag moves the tile's element directly and only redraws the board when the preview
       changes, not on every pointer event. A resized board is not animated, and nothing is
       under `prefers-reduced-motion`.

197. **The board is a black canvas with a dot grid.** Behind the tiles the board is black with
     a fine grid of dots (22 px apart), always, and the tiles are cards on it; before, the dots
     showed only while arranging and the tiles had no background of their own. Black is for dark
     themes: in a light theme the canvas takes the page's colour (`light-dark()`, which follows
     the theme's mode), since a black board under light cards would fight the theme. While
     arranging, accent dots mark the snap grid's cells over the fine ones. It is not a theme
     token: themes set the sixteen tokens they always have.

198. **A tile resizes from every side and corner, and its edges are shared borders.** While
     arranging, a tile had one resize handle, the bottom-right corner. Now a strip along each
     side and a marked corner at each end resize it: the side or corner held follows the pointer
     and the opposite one stays (`stretched` in `web/src/board/grid.ts`).
     - A full board has no free cell, so a resize that only took empty space was refused nearly
       everywhere. A tile's edge is now a border it shares (`reshapeTile`): a neighbour it grows
       over gives way, keeping the part on its own side, down to its modules' minimum (past
       that the resize is refused, with the red preview); and when an edge pulls back, a
       neighbour whose whole side lay along it follows. So a border dragged one way and back
       leaves the board as it was.
     - Only cells the resize itself freed are filled. Empty cells that were there before stay
       empty, and an edge with nothing beside it leaves empty cells.
     - Shift and the arrow keys, which resize from the top-left corner, follow the same rule.
       The bottom-right corner is still the one button a screen reader finds.

199. **Only the tiles across an edge follow it, and they come back past a notch.** Decision 198
     let any tile grow into the cells an edge left, if its whole side lay along them. Two things
     were wrong with that.
     - An edge that pushed only part of a neighbour's side trims the whole side, which leaves a
       notch beside the tile that no tile can take as a rectangle. Pulled back, the neighbour
       stayed where it was, since the notch was not a cell the edge had left. Now a tile follows
       when the strip along its side is empty and at least one cell of it was left by the edge,
       so it comes back past the notch (`follow` in `web/src/board/grid.ts`).
     - With that alone a tile beside the edge would drop into the space too (the chat falling
       into the room a narrowed terminal left under it). So a tile follows only the way the edge
       went: across the edge, not beside it. A side dragged out and back gives the same board.
     - The notch itself stays: it joins whatever empty space is beside it. What a neighbour gave
       up beyond the tile's new box still goes to any tile whose whole side lies along it.
     - A round trip is not always the same board: a tile across the edge follows it even if the
       edge had grown over empty cells on the way out, not over that tile.

200. **The CI workflow is disabled on GitHub.** On 2026-12-06 the user asked for it off: every
     push to `main` was failing and mailing them. It is switched off in the repository's
     settings (`gh workflow disable ci.yml`), not in `ci.yml`; `gh workflow enable ci.yml` turns
     it back on. What was failing:
     - `workspace/git.test.ts` on Linux and macOS: a file in a folder's place fails the spawn
       with `ENOTDIR` there, `ENOENT` on Windows. `git()` now treats both as a missing folder
       (decision 192). The first fix handled `ENOTDIR` in the "error" event and still failed
       there: Node throws `ENOTDIR` from `spawn` itself, and reports only a few failures
       (`ENOENT` among them) through the event. `git()` now catches what `spawn` throws too; a
       test with a NUL in the path covers that on every system.
     - `workspace/snapshots.test.ts` over the 5 s default on the Windows runner. It has the
       30 s limit the other tests that run real git have.
     - The packaged app's `--smoke` test on all three systems, "the window never connected",
       since commit `b158e44` (the projects list as a board module). Not looked into yet.
       (Decision 201 finds and fixes it.)

201. **The smoke test reads the connection from the page, not from its text.** The desktop
     app's `--smoke` run opens the window and waited until the page showed the word "Connected"
     (decision 103). Decision 184 took that badge away: a live connection shows nothing. So the
     window connected and the test never saw it, on every system. The app itself was fine.
     - The web client now puts the connection's state on the root element
       (`data-connection`, set in `AppShell`), and the smoke test waits for `live`. A failure
       names the state it last saw.
     - It first showed in CI at `b158e44` only because pushes close together cancel each
       other's runs; the badge went in `ae824bb`.
     - Text on a page is copy, and copy changes: a test outside the web package should not
       depend on it.

202. **CI is on again.** Switched back on the same day (2026-12-06), at the user's word, once
     its three failures had fixes (decisions 200, 201). The workflow can also be started by hand
     now (`workflow_dispatch`, `gh workflow run ci.yml`): while it was off, pushes started no
     run, so the fixes had none of their own.

203. **The thread header and the top bar carry no controls.** At the user's word the thread
     header lost the context meter, the Actions menu, the git controls (branch, changes, Commit),
     the three side buttons (decision 194), Arrange and the thread menu; the top bar lost
     Scheduled. The header is the thread's status, title, project and agent; the top bar keeps
     Settings.
     - Nothing became unreachable. Arranging, the starting layouts, the three sides (Mod+B, Mod+J,
       Mod+Alt+B) and scheduled tasks are palette commands as before. Deleting the open thread
       was only in the thread menu, so it is a palette command now (`thread.delete`).
     - Context, project actions and git live in their modules (Context, Commands, Git): with the
       module off the board, its palette commands are off too, which is S71 holding in the other
       direction. The usage meters still fall back to the header when Usage limits is not on the
       board.
     - `SideToggles.tsx` became the hook `useSideActions`.

204. **The top bar has two icons: Edit layout and Settings.** At the user's word Settings is its
     icon alone, in the text colour, and a second icon beside it turns arrange mode on and off.
     Each has its name as a tooltip and for screen readers.
     - Edit layout runs the palette's `board.arrange` action, so it shows exactly when that is
       offered: on a thread page whose board can be arranged (not on Home, Scheduled or Settings,
       and not when the board is stacked on a narrow window). It is lit while arrange mode is on.
     - The palette command is named "Edit layout" too (it was "Arrange the board"), so the button
       and the palette say the same thing (S71).
     - Arrange mode moved from the thread page's own state to a small store (`useArranging`) so
       the top bar can show it; leaving the thread still ends it. This amends decision 203, which
       left arranging to the palette alone.

205. **Add project is an icon.** At the user's word the sidebar's "Add project" button is a
     folder-with-a-plus icon at the right of the header, named in its tooltip and for screen
     readers. A project's own plus still starts a thread in it, which is why this one is not a
     bare plus. The dialog and the palette command are unchanged.

206. **Account, model, effort and mode are pickers with icons.** The thread's settings above the
     composer were native `<select>` boxes with a text label each. At the user's word they are
     `Picker` buttons (`web/src/components/Picker.tsx`): an icon, the current value and a caret,
     opening a menu of the options with an icon each and a tick on the current one.
     - Icons: the account's provider logo; a chip for the model; a gauge for effort; a shield for
       the agent's own modes; and for CodeForge's modes a checked shield (supervised), a pencil
       (auto-edit) and a bolt (full access).
     - The word "Account", "Model" or "Mode" left the row: it is the button's tooltip and
       accessible name ("Mode: Plan") and the menu's heading. The hints that were tooltips still
       are. A model's "default" mark and an agent mode's description show beside the option.
     - The menu is drawn over the page (a portal, fixed position) so no tile clips it, opens
       upward when there is more room there, and closes on Escape, a press outside, a pick,
       scrolling or resizing. Arrow keys, Home and End move through the options.
     - What is offered and what each choice does are unchanged (S42, S43).

207. **A run's Changes and Roll back are icons.** At the user's word the two text links under a
     finished run are icon buttons: the Changes module's own icon for the run's diff, and an
     undo arrow for rolling back. Each keeps its name as the tooltip and accessible name; what
     they do is unchanged (S30, S31).

208. **One visual language: flush panels, a breadcrumb top bar, a composer card, a sidebar foot of
     icons.** At the user's word the app takes its look from T3 Code and the older CodeForge (the
     user's fork of it, `../codeforge`), as far as a board of modules allows.
     - Surfaces: neutral near-black and near-white palettes replace the blue-grey ones, in
       `styles.css` and `theme/builtin.ts` alike (the contrast test covers both). The sidebar and
       top bar sit on the page colour, tiles on the card colour, and menus and the composer on
       `--raised`, mixed from the theme's own card and text so imported themes get it too.
     - The sidebar, the page and the board's tiles are divided by hairlines, with no gaps or
       rounded cards. Tiles stand apart as cards only in Edit layout, where the snap grid needs
       the gaps; an empty cell still shows the dot canvas (decision 197).
     - A thread's project and title are a breadcrumb in the top bar (a portal into
       `useTopbarSlot`), with its worktree chip and the usage fallback. The thread header row is
       gone; the account's chip left with it, since the composer's picker names the account.
       Other pages keep their own header.
     - The composer is one card: the text, and under it attach, the thread's pickers
       (decision 206) as plain text until hovered, Steer, and round Stop and Send buttons with
       icons. In a narrow tile the pickers shorten rather than wrap.
     - The sidebar: search is plain text with its icon, beside Add project and a New thread button
       that runs the palette's `thread.new`. A project is a quiet heading with its thread count;
       a thread row ends in how long ago it last moved (`shortAge`), and the pin takes that place
       under the pointer and on a pinned thread. The foot is a row of icons: Settings, Usage (a
       popover of every account in use and its limits) and the account for new threads (the
       picker, icon only). In a board tile the foot leaves Settings out; the top bar shows
       Settings whenever the fixed sidebar is not on screen.
     - Labels are sentence case in the UI font: no uppercase headings, and inputs no longer use
       the code font. Scrollbars are thin.

209. **A project's plus makes the thread at once.** At the user's word the plus beside a project
     no longer opens a menu of questions: it creates the thread straight away, on the account new
     threads use there (the project's default, else this browser's choice), the same thread
     Mod+N makes. The rest moved under a More button beside it: a thread on another account, a
     thread on a new branch, the project's default account, and Remove project, which was a
     button of its own. The menu closes on Escape or a press elsewhere.

210. **An @ word in the message box offers the thread's files.** At the user's word, typing `@`
     at the start of a word opens a list over the composer: the top of the working folder when
     nothing follows the `@`, and a name search (`files.search`, which already skips ignored
     files) once letters do. Up and Down move, Enter or Tab picks, Escape closes the list and
     does not stop a run. A pick writes `@path` into the message, in quotes when the path has a
     space, and that text is what the agent receives: the agent sees the path and opens the file
     itself (checked with the Claude ACP agent, which edited the file named), so nothing is
     attached and no new message field exists. A folder pick ends in `/` and keeps the list open
     on that folder. "Mention a file in the message" in the palette types the `@` (S71). The
     rules are in `web/src/components/mention.ts`.

211. **Tool rows are quiet lines and the approval card is neutral.** The restyle (208) dropped
     the tool card's own background, which let the status dot's colour rule (`.status-running`)
     paint whole cards in the accent colour. Status colours now apply to `.status-dot` only.
     Tool calls, web searches, file changes and reasoning each read as one line with an icon,
     like a command, and open to their detail where there is any; a file change names its
     files ("Edited `todo.md`"). The approval card sits on the raised surface with a hairline
     border, a small badge, the tool and path on one line, and a file preview coloured as a
     diff, with the two file lines and hunk headers muted (`web/src/components/diffLine.ts`).
     The primary button is the text colour on the card colour, so the accent is left for
     links, focus and unread marks.

212. **The tokens line is a choice, and a reply can be copied.** At the user's word the line
     under a reply ("285.1k in · 1.8k out · ≈ $1.90 · 19.9s") sits behind a switch: Appearance
     settings, "Show tokens, cost and time under each reply", also in the palette. It is this
     device's choice, kept in the browser like the theme, and it starts on, as before. Each
     finished run that has agent text gets a Copy button beside Changes and Roll back: it
     copies everything the agent wrote in that run, in order, as the Markdown it was written
     in, without tool rows, reasoning or a subagent's own messages
     (`web/src/components/replyText.ts`). "Copy the last reply" in the palette does the same
     for the newest run (S71). Where the page has no clipboard access (plain HTTP on a network
     address) the copy goes through a text box that is on the page for that moment.

213. **Debug mode shows what answered each run.** At the user's word (a reply came back faster
     than expected and nothing on screen said which model or account had answered), Appearance
     settings and the palette have a debug switch, per device and off by default. With it on,
     each run that started shows a small panel of selectable text: the model that answered
     beside the one the thread asks for (marked when a different family answered), the account
     and how it is signed in, fast mode and service tier, timings, the token split and the ids.
     The Claude adapter records these on the run's usage item under `debug`, from what the CLI
     itself reports: `model` on each assistant message, the turn's `init` message, the result,
     and `accountInfo()`. A detail the CLI did not report is absent, never guessed; the CLI's
     API time is left out because it is a total for the session, not the turn. They are
     recorded always, so turning the switch on explains runs already made (from this change
     on). Codex and ACP agents report none of this yet: their panel shows what CodeForge knows
     (account, what was asked for, times, run id) and says the model was not reported. The
     account row names the thread's account as it is now. Rules:
     `web/src/components/runDebug.ts`.

214. **A finished thread can be settled.** At the user's word (T3 has it, and a finished thread
     otherwise stays in the list for good), a thread has `settledAt`, set by `thread.setSettled`
     and carried by `thread.settled` (migration 20). It lives on the server, so every device
     shows the same list. A settled thread leaves its project's list and the Pinned list for a
     "Settled" shelf under the project, closed by default and remembered per device like a
     collapsed project: the latest settled first, ten at first and twenty-five more a step; the
     thread on screen is listed even while the shelf is closed, and a search looks through all
     of them. The project's count, previous and next, and Mod+1…9 cover only threads in play.
     Settle is a checkmark on the sidebar row and in the thread's top bar, "Settle this thread
     or bring it back" in the palette (S71) and Mod+Shift+S; the same control brings a thread
     back. Settling the thread on screen moves on to the next thread of its project, so several
     can be put away in a row; with none left it goes home. A message from the user brings the
     thread back by itself; a scheduled run does not, so a settled scheduled thread stays put
     away. Nothing else changes: runs, the worktree and the board are as they were. T3's
     auto-settle and snooze are left out. Rules: `web/src/components/sidebarThreads.ts`.

215. **Threads have a right-click menu.** At the user's word, a right-click on a sidebar row
     opens a menu at the pointer: New thread in the project (not on Pinned rows), Pin or Unpin,
     Settle or Bring back, Rename, Copy title, Copy folder path (the worktree, else the
     project's folder), and Delete for an admin, which asks first as before (decision 203).
     It is a `menu` with arrow keys, Home and End, Escape and a press outside to close, kept
     inside the window (`web/src/components/ContextMenu.tsx`). Rename is also in the palette;
     the other items already were. Left out of T3's list for now: snooze, regenerate title,
     mark unread, filter, auto-settle, archive and project settings.

216. **Modules, the sidebar and pages are containers in every view.** At the user's word (in
     Edit layout the modules stood apart as cards and read better than the flush panes outside
     it), a board tile always has the 6 px gap around it, rounded corners and its hairline, on
     the dot canvas. The fixed sidebar is a container of the same kind, on the card colour, and
     so is a page that has no board (home, settings and its nav); the workspace behind them is
     the canvas's colour. This replaces the "no gaps or rounded cards" part of decision 208;
     the top bar stays flush on the page colour. A sidebar inside a board tile takes its
     tile's edges, not its own. Edit layout now adds only what arranging needs: the dashed
     outline, the grips and handles, the title bars and the accent dots of the snap grid. Since
     the gap is the same in both, tiles no longer shift sideways when Edit layout opens. Every
     container has a title bar with its icon and name: the chat tile shows its bar outside
     Edit layout too, and the fixed sidebar has one reading "Projects", as its tile does.

217. **A thread's breadcrumb sits in the chat tile's title bar.** At the user's word, the
     thread's status dot, project, title and worktree chip moved from the top bar (decision
     208) into the chat tile's title bar, after the module's name and a hairline: "Chat |
     project / title". The title is still the page's one `h1`, and it shortens when the tile
     is narrow. The top bar keeps the thread's controls on the right: Settle, the usage meters
     when no usage module is on the board, Edit layout. The thread page hands the breadcrumb to
     the board as `chatHead` on the module context, so the board still knows nothing of
     threads.

218. **Modules resize from the gaps without Edit layout; moving still needs it.** At the user's
     word, outside Edit layout the gap beside a tile is a resize handle: a strip along each side
     that is not on the board's own edge, and a square where two meet. It lights up under the
     pointer, and a drag shows the same preview and follows the same shared-border rules as in
     Edit layout (decisions 198 and 199), so neighbours give way or follow. Two tiles share a
     gap, so the longer side lies on top (`gapHandles` in `web/src/board/grid.ts`): a press
     beside a tall tile moves the whole border with every tile along it. Finer changes, a single
     short side under a long one, are for Edit layout, as are moving, joining tabs, removing
     and the keyboard (Shift and arrows). There are no gap handles on a device without the
     `run` scope, in the narrow stacked layout, or while a side of the board is hidden, since
     the tiles drawn then are not where the saved board has them.

219. **The fixed sidebar resizes from its edge.** At the user's word (after decision 218 they
     dragged the gap beside the sidebar and nothing moved: the fixed sidebar is not a board
     tile), the gap right of the fixed sidebar is a handle like the board's: a drag moves the
     edge, a double-click puts it back to 280 px, and with focus the arrow keys move it 16 px
     and Home and End take it to its limits, 200 and 520 px
     (`web/src/components/sidebarWidth.ts`). The width is this device's, kept in the browser
     like the theme, and the settings nav takes the same width. It is in pixels, not grid
     columns, because the sidebar sits outside the board. No handle at phone width, where the
     sidebar lies across the top, or while the sidebar is hidden. A sidebar on the board as a
     module resizes as any tile does.

220. **The fixed sidebar folds to a rail of icons.** At the user's word, a button at the right
     of the sidebar's title bar folds it to one column 48 px wide, and opens it again; the
     palette has the same action (`view.sidebarRail`). In the rail each thread is the logo of
     the agent its account runs, over the account's colour when it has one, with the thread's
     title and project as its tooltip and its name for screen readers. A thread that is
     running, waiting for an answer or failed carries its status dot on the logo's lower
     corner, an unread one the unread dot on the upper; an idle thread carries none. The
     right-click menu is the list's own. Pinned threads come first and show once, a hairline
     parts one project from the next, a folded project shows only the open thread, and of the
     settled threads only the open one shows. The rail keeps New thread and the foot's three
     icons, stacked; search and Add project are in the open sidebar, and the search shortcut
     opens it first. Folded is this device's choice, kept in the browser like the width
     (decision 219); there is no edge to drag while folded, and the settings list keeps the
     full width. At phone width the rail is one row across the top. A sidebar on the board as
     a module does not fold: its tile sizes it.

221. **A mode chosen while a run is going applies at once.** At the user's word (a thread started
     supervised kept asking after they switched it to full access): the mode was only handed to
     the agent when a message started a turn (decision 87), so a change made mid-run waited for
     the next message. Now `thread.setRuntimeMode`, and `thread.setModel` when it changes the
     agent's own mode, queue a `mode-apply` job while a run is active; it hands the thread's
     mode to the live session (`ProviderSession.applyMode`), and the agent's next action follows
     it. With nothing running, the next turn's start carries the mode as before, and entering or
     leaving full access still reopens the process then (decision 87). What each adapter does:
     - **Claude:** supervised and auto-edit are the CLI's own modes, set live
       (`setPermissionMode`). Bypass is granted when the process starts, so for full access
       chosen mid-run the adapter allows what the CLI still asks about, until the next turn
       reopens the process in bypass. A process started in full access leaves and re-enters it
       live. A question from the agent (`AskUserQuestion`) is never answered for the user.
     - **Codex:** a policy changes only with a turn. For full access chosen mid-run the adapter
       accepts the command, file-change and permission approvals Codex still raises; a question
       or a tool server's request still goes to the user. Auto-edit chosen mid-run, and any
       tighter mode, apply with the next turn: the running turn's sandbox cannot be changed, and
       accepting file changes for it would also accept writes outside the project.
     - **ACP:** the agent's mode is set at once (`session/set_mode` or its config option).

     The job is bound to the live process: a restart retires it. A model or effort chosen
     mid-run still waits for the next turn. An approval already on screen: decision 222.

222. **Entering full access approves the approval on screen.** Asked whether a card already
     waiting should stay when the thread goes to full access, the user said to approve it:
     choosing "everything is allowed" with the request in front of them is the answer to it.
     `thread.setRuntimeMode` to full access during a run answers each open approval with the
     option its agent offers for approving once (tone `approve`: Claude's `allow`, Codex's
     `accept` or `grant`, the replay account's `allow`), in the same decision as the mode
     change, and the run resumes when none is left open. The `mode-apply` job is queued before
     the answers' delivery jobs, so the session has the mode before the agent goes on and its
     next action does not ask again. Left for the user: a question (it is not an approval), an
     ask with no one-time approval among its options (a tool server's request), and everything
     when the new mode is below full access. This is the user's own act, not the server
     answering for them: recovery and process loss still never answer an ask. ACP agents have
     no full access of CodeForge's (their modes are their own), so their cards stay.

223. **Tool calls stay expanded unless this device folds them.** A run of commands, file reads
     and edits shares one line ("Ran 5 commands") over its rows. It used to fold into that line
     as soon as the last one finished; the user wanted the rows left in view, and expects
     others to want them folded. A per-device setting, Settings → Appearance → "Keep tool calls
     expanded" (`codeforge.toolCallsFolded` in `localStorage`, on unless turned off), decides
     what a finished group does; the palette has the same action (`view.toolCalls`). A group
     with one still running is open either way, and a click on a group wins over both for as
     long as the page is open (`components/toolCalls.ts`, `groupOpen`). The setting is about
     the list of rows only: each row's output still opens on a click, as before.

224. **Settled threads share one shelf at the sidebar's foot.** Decision 214 put a "Settled"
     shelf under each project. The user wanted them all the way at the end, in a place of
     their own, so the shelf is now one section between the projects' list and the sidebar's
     icons, holding the settled threads of every project, the latest settled first
     (`sidebarLists`). It is closed until this device opens it (`codeforge.settledShelf`; the
     per-project `codeforge.settledOpen` is no longer read), lists ten and then twenty-five
     more a step, takes at most 45% of the sidebar's height and scrolls by itself under its
     heading. As before, the thread on screen is listed while the shelf is closed, a search
     lists every match, and the rail shows only the open one. A row there names its project in
     its tooltip, and its right-click menu has no "New thread in the project", like a Pinned
     row. A project lists only its threads in play, and one with none says so. Everything
     else in decision 214 stands.

225. **A command's text keeps its lines.** An open command row showed its command as one
     wrapped paragraph, so an inline script (a `python3 - <<'EOF'` heredoc) filled the page as
     a wall of text while it ran. The command line now keeps the line breaks it was typed with
     and is at most about eight lines tall, scrolling in place beyond that.

226. **An eye beside each account opens that account.** Taken from the earlier CodeForge at
     the user's word: in the sidebar's "New threads use" menu every account has an eye at its
     row's end (Right reaches it from the keyboard, Left goes back). It opens a dialog with
     the account at a glance: provider, status, who is signed in (masked until asked), config
     folder or launch command, CLI version, models and current usage limits. For an admin,
     Edit swaps in the same form the Accounts page uses, and All settings goes to that page.
     The palette has "Show the open thread's account" (`account.view`). The menu's `Picker`
     takes an optional action per option; the status rule the chip follows is
     `settings/accountStatus.ts`. The dialog loads on demand, so the entry bundle does not
     carry the account form. Left out of the old menu: "Add Claude account" (Settings →
     Accounts adds any kind).

227. **Usage is a window.** Also from the earlier CodeForge, in place of the small popover of
     decision 208: the sidebar's usage button, "Usage" in the palette and Mod+U open a window
     with Cost, Tokens and Limits. Cost and Tokens cover the past 24 hours (by the hour), 7,
     30 or 90 days (by the user's calendar day): four figures (API estimate, runs, processed
     tokens, share of input read from cache), one bar per hour or day with the bar under the
     pointer read out above the chart, and the period split by model and by account. Limits
     lists each account's windows in full. The figures come from the usage item every run
     already records (`usage.summary`, scope `read`; `server/src/services/usage.ts`), so they
     cover work done in CodeForge on this server and nothing run in a CLI outside it; the
     earlier app scanned the CLIs' own session history, which is not brought over. The model
     is the one the agent reported for the run, else the one chosen on the thread; the account
     is the thread's. Cost is what the agent reported, an estimate at API rates and not a
     subscription bill; runs with no reported cost are counted and said so. Also left out:
     model price overrides, reset credits, and the environment and provider filters.

228. **A module is dragged from the Add bar to where it goes; it is never made a tab for the
     user.** Clicking a module in the Add bar on a board with no free cells made it the last
     tab of the largest tile, so on the default board every module added ended up in the same
     tile. The user wanted to pick a module up and put it where it belongs, with tabs only
     when they group modules themselves. A module in the Add bar is now dragged onto the
     board (`Arrange.tsx` hands the press to `Board.tsx` once it has moved 4 px), with its
     name beside the pointer and the ghost showing where it lands. The ghost is red where the
     board rules refuse the drop, and letting go off the board adds nothing. A click or a key
     press on the module (and "Add to board" in a module's side panel) still adds it without
     a drag: in the first free spot, else beside the largest tile, which is split across its
     longer side, the chat and the projects list last (`addModule`). With nothing to split it
     says there is no room. This replaces the tab fallback of decision 182. Where a dragged
     module is let go decides what happens (`dropModule` in `board/grid.ts`):
     - on free cells it is placed there, as a double-click adds one (decision 189);
     - on a tile's body that tile splits and the module takes the half the pointer is nearest
       (`sideAt` in `board/pointer.ts`), cut as near the middle as both minimums allow. The
       chat can be split this way, though still not joined;
     - on a tile's header it joins as a tab, the only way a new module becomes one;
     - on an edge or corner of the board it docks at its default size and the other tiles
       give up the room, as a dragged tile does (decisions 195, 196).

229. **Usage reads the CLIs' own session history, and looks like the earlier CodeForge's.**
     Decision 227 counted only the runs CodeForge made. The user wanted what the earlier app
     showed: everything done with each CLI on this computer, in the same layout.
     - Where the figures come from (`server/src/services/usage.ts`, `readUsage`): a Claude
       Code account is read from `<its config home>/projects/**/*.jsonl`, a Codex account
       from `<its home>/sessions/**/*.jsonl` (`server/src/usage/history.ts`,
       `records.ts`). Those hold CodeForge's own runs too, so for such an account the usage
       items CodeForge records are left out, and two accounts on one home are read once.
       The ACP wrappers of the two (`acp:claude-acp`, `acp:codex-acp`) run the same agents
       and are read from the CLI's default home. Any other account, and one whose history
       folder is not there, still comes from CodeForge's own usage items. The breakdown is
       therefore by provider, not by account: a history does not say which account wrote it.
     - Counting once: Claude Code writes an assistant message once per content block, and a
       resumed session copies its parent's lines, so a request is keyed by message and
       request id and the largest figures seen are kept. An advisor's calls are requests of
       their own model. A Codex request is counted from its `token_usage_record` (keyed by
       response id); a rollout from before those records is read from the growth of its
       running `token_count` totals, and a fork's copied history is left to its parent.
       The earlier app's reader handled more of Codex's old formats (bridging requests a
       snapshot skipped, service tiers resolved from another file); those are not brought
       over.
     - Reading 5 GB of history took 2.9 s cold and 14 ms warm on the user's machine: files
       are streamed and only lines that can hold usage are parsed, a file is read again
       only when its size or time of change differs, and files not changed in the last 92
       days are skipped. The figures are kept in memory, not in the database.
     - Cost: transcripts carry no cost, so requests are priced at published API rates from
       LiteLLM's public table (`server/src/usage/pricing.ts`, `prices.ts`), as the earlier
       app did: input, output, cache read, cache write (five minutes and one hour), fast
       tiers and long-prompt tiers. This is the server's first request to the internet on
       its own: one GET to raw.githubusercontent.com, at most once a day and only when the
       Usage window is opened, sending nothing about the user; the answer is kept in
       `model-prices.json` in the data folder and used when offline. A model with no
       published price shows "No price" and its tokens are counted as unpriced. An agent's
       own reported cost, when there is one, is kept.
     - The window (`web/src/components/UsageDialog.tsx`, `usageView.ts`): the period's cost
       or tokens and session count, each provider with its share, a chart with one line per
       provider from the floor and a note under the pointer, the totals (processed, cached
       input, uncached input, output, cache savings), the split by kind of token, and a
       table by model or by day (hour for the past 24 hours), which is also the chart's
       figures as text. Claude Code keeps its orange and Codex the text's ink; other agents
       take blue, aqua, violet and magenta, which pass the colour-blind checks on both
       cards (the earlier app's greys and teal did not).
     - Still left out: model price overrides, reset credits, the environment and provider
       filters, cost by speed, and a refresh button (changing the period reads again).

230. **A streaming reply is shown a finished piece at a time, parsed block by block, and each
     piece fades in.** The user found replies slower and laggier to watch than in the earlier
     app. That app (a fork of T3 Code, which still works this way) never drew single tokens: its
     server released text only up to the last Markdown boundary, at most every 400 ms, its
     client re-parsed only the last block of a streaming reply, and new blocks faded in.
     CodeForge drew every delta and ran the whole reply through `react-markdown` each time, so
     the cost of an update grew with the reply (2 ms under 2 KB, 11 ms at 10 to 15 KB) and
     half-written Markdown (an open `**`, a growing table, an unclosed fence) reflowed on
     screen. Three changes, all in the web client, for assistant text and reasoning alike; the
     server still sends every delta and commits every 100 ms, and copy, search and the stored
     item are untouched:
     - **Reveal** (`components/streamText.ts`, `useRevealedText.ts`). While an item is
       `running`, its text is drawn up to the last finished piece: a blank line, a closed code
       fence, or the start of the list item or heading being written. A heading or an all-bold
       line waits for what follows it. Pieces show at most every 400 ms. A finished item shows
       whole at once.
     - **A cap on the wait**, which the earlier app did not have: it showed held text only once
       the provider had been silent for 800 ms, so a long paragraph or code block stayed
       hidden until it ended. Here text that has reached no finished piece for 800 ms is shown
       up to its last line end, else its last sentence end, else all of it.
     - **Blocks** (`splitBlocks`, `Markdown.tsx`). A streaming reply is cut after blank lines
       outside code fences, where the next line starts at the margin and does not carry a list
       on, and each block is its own memoized parse. A reply with a link definition, a
       footnote or HTML outside its code is left whole, since those reach across blocks. A
       finished reply is parsed whole, so a wrong cut cannot outlive the stream.
     - **Fade** (`styles.css`). Under `data-streaming`, a new block or list item fades in over
       600 ms with `@starting-style`; nothing replays when a finished thread is opened, and
       reduced motion turns it off.
     - **Measured** in the browser with the replay provider on a 10 KB reply of mixed Markdown
       (2 words every 30 ms, 40 s): the page spent 5.6 s on the main thread before and 1.7 s
       after, and went 8 ms or longer without yielding 40 times before and twice after.
     - Not done: a setting to draw every token as before, and applying updates on animation
       frames (the client still uses a 16 ms timer).

231. **Git joins Changes: one module to read the changes and commit them.** The board had a
     Changes module (the diffs, with review comments) and a Git module (branch, counts,
     Commit, Push and the pull request), and the user asked whether they were the same thing.
     They were two halves of one job, so the Git module is gone and its strip sits at the top
     of Changes, staying put while the diffs scroll under it (`board/modules.tsx`,
     `GitControls`). In a folder that is not a repository the strip shows nothing; the diffs
     already say so. The palette's Commit, Push and Create PR are on while Changes is the tab
     showing, as they were for Git (decision 203). `git` is no longer a module kind, so a
     saved board that holds it would be refused by the board rules: `boardOf` now leaves out
     the modules a client does not have, and a tile left empty, and keeps the rest of the
     layout, where before any unknown module brought back the default board. The space a Git
     tile had is left empty for the user to fill.
232. **Usage is a large window with its controls in the header, as the earlier CodeForge had
     it.** Decision 229 copied the earlier app's figures and sections into a 760 px dialog
     with a dimmed page behind, the tabs in its body and a Close button at its foot. The user
     said the earlier app did not show it like that. It showed a window: up to 1280 by 960 px
     inside a 24 px margin, nothing dimmed behind it, a 48 px header that drags it and holds
     the title, the dates covered, the period, Cost, Tokens and Limits, a refresh button and
     the close button, and under it a scrolling page 1024 px wide (the earlier app's
     `AppRouteModal.tsx` and `UsagePage.tsx`).
     - `web/src/components/Window.tsx` is that window, on the native `<dialog>` so focus stays
       in it and Esc closes it. Its backdrop is clear and covers the page, so a press on the
       page lands on the dialog itself and closes it. A drag that starts on a button does
       nothing; a dragged window keeps 120 px on screen and its header never leaves the top.
       It is not saved where the window was left: it opens centred each time.
     - The page follows the earlier one's sizes: the figure at 36 px, the chart 224 px tall,
       the split by kind of token at half the width, a rank column in the model table and a
       hover on its rows. The period reads Past 24h, 7 days, 30 days, 90 days.
     - Refresh asks the server again, which reads only the session files that changed. It is
       the palette's "Refresh usage" while the window shows Cost or Tokens (`usage.refresh`).
       Limits arrive with the accounts' own events, so that tab has no refresh.
     - Limits (`UsageAccounts.tsx`) follows the earlier app's rows: accounts under their
       provider, each a bordered card; each window a line with its name, the share used and
       left, a pace icon and "Resets in 3 hours", over a 12 px bar in the account's colour
       with a mark where the window's time stands (`limitPace` in `usageView.ts`: five points
       either side of the time gone count as on pace). The bar still turns amber at 20% left
       and red at 10% (10), which the earlier app did not do.
     - Left out: the earlier app's dialog for one model (a click on a model's row), its
       split of cost by speed, and its open and close animation.
233. **A run is running once Claude sends its first request, and says what it is waiting for, as
     the earlier CodeForge did.** The user saw "Starting" for up to a minute after sending. Their
     own 30 Claude runs spent 10.4 s in `starting` on average and 29 to 62 s in the slowest
     four, all on a process that was already open: the Claude adapter counted a turn as started
     only at its first text or thinking delta, so the model's whole time to its first word read
     as "Starting". The earlier app marked a run running before it sent the turn and derived the
     label from what the provider reported (`threadExecution.ts`, `ClaudeAdapterV2.ts`).
     - The Claude adapter reports the turn started at the CLI's `system` / `status: requesting`
       message for the turn's first request, or at the model's first stream event from a CLI
       that sends no such message (`providers-claude/src/translate.ts`). Stop is sent only after
       a turn started, so it no longer waits out the model's thinking.
     - A run has a `startup` step, `connecting` or none (`RunStartup`, migration 21, event
       `run.startupChanged`, adapter event `startup-updated`). Claude sets it with that first
       request and clears it at the model's first answer; a new attempt starts without it. Only
       a turn's first request counts: later ones are the model at work.
     - The live run's chip (`web/src/components/runActivity.ts`) reads "Starting Claude Code",
       then "Connecting to Claude Code", then "Thinking" while nothing but reasoning is in
       progress, and "Running" while text or a tool is. It read "Starting", then "Running".
     - Differs from the earlier app: a run is running at the first request, not before the turn
       is sent, so Stop's wait still means the provider has the turn. Other `system` messages do
       not end `connecting`; there any message did. Its steps for a launching process (MCP
       servers, plugins, hooks, skills, resuming) are not reported here, nor is its timer that
       failed a request left unanswered: the watchdog's 90 s of silence covers that (04).
     - Codex and ACP agents report no step: they read "Starting Codex", then "Thinking" or
       "Running".
234. **A streaming reply redraws only its own turn, and the client applies stream updates on the
     screen's frame.** Two leftovers of decision 230, both in the client:
     - **Turns.** Every commit (ten a second while a reply streams) replaces the thread's items,
       and the timeline built a new entry list for every run from them, so each memoized run
       block was drawn again, in a long thread hundreds of them. The timeline now keeps the
       list a run had when its entries are the same objects (`components/keepSame.ts`,
       `sameEntry` in `ThreadPage.tsx`), and `ItemBlock` is memoized, so within the streaming
       run only the item that changed is drawn.
     - **Frames.** The client applied queued stream messages on its own 16 ms timer, which
       drifts against the display and can land two updates in one frame or none. It now takes
       a `requestFrame` option; the web client passes `frameOrTimer` (`web/src/frame.ts`): the
       next animation frame, with a 250 ms timer behind it, because a hidden tab gets no
       frames and its threads must still keep up for titles and notifications. Other hosts
       and the tests keep the timer.
     - Not measured in a browser: the tests show the lists are kept and the frame is used.
235. **Code blocks in replies are drawn in their language's colours.** A fenced block that names
     a language (25 grammars and their usual short names, `components/highlight.ts`) is
     highlighted with highlight.js through lowlight, which gives a tree of spans, so the
     client still never sets HTML from an agent's text (`CodeBlock.tsx` reads only class
     names and text from the tree).
     - **Loaded when used.** The highlighter and its grammars are one lazy chunk
       (`highlightEngine.ts`, 36.6 KB gzipped), fetched by the first block that names a known
       language. The block is drawn plain at once and coloured when the chunk arrives; a
       failed fetch leaves it plain. One file and not one per grammar, because the desktop
       package's file budget counts the web client's files. lowlight's entry also exports
       every grammar it knows (290 KB gzipped); importing `createLowlight` by name lets the
       bundler drop them.
     - **Left plain:** a fence with no language or an unknown one (guessing costs a parse per
       grammar and is often wrong), inline code, and a block over 100,000 characters.
     - **Colours** are the theme's own tokens (`accent`, `success`, `warning`, `text-muted`,
       `danger`) mixed toward `text` in the stylesheet, so installed themes colour code
       without new tokens. On the built-in themes each is at least 4.8:1 on the block's
       background.
     - **Budget.** The entry script grew 1.2 KB. The lazy chunk is counted in a new row,
       `reply js`, apart from the app's own scripts (`scripts/check-web-budget.ts`,
       `notes/budgets.md`).
236. **A mermaid block in a reply is drawn as a diagram.** The renderer is pele (MIT, no
     dependencies, the one T3 Code uses), which draws Mermaid's diagram types to SVG and takes
     its colours from CSS variables, here set from the theme's tokens (`.diagram`).
     - **Loaded when used.** The renderer with every diagram type, and DOMPurify, are one lazy
       chunk (`diagramEngine.ts`, 267 KB gzipped) fetched by the first diagram. pele can load
       each type as its own chunk; that is about fifty more files in the desktop package, so
       it is one file.
     - **Agent text is untrusted.** pele escapes labels; links and images are switched off;
       and its SVG goes through DOMPurify into an inert fragment with `a`, `image`,
       `foreignObject` and `style` elements and `href`, `src` and `srcset` attributes removed
       before it reaches the page. The app's own policy (no inline script, no remote images)
       stands behind that.
     - **While a reply streams**, the block being written is shown as code: half a diagram
       is an error. It is drawn once text follows it or the reply ends (`Markdown.tsx`,
       `settled`). A diagram that cannot be drawn, or a renderer that cannot be fetched,
       shows a line saying so and the source.
     - Not built: zoom, expanding a diagram to full size, and math in labels.
237. **An image a reply names is shown, if it is an image file in the thread's folder or a
     temporary one.** Agents write `![Home page](shots/home.png)` after taking a screenshot;
     the client used to draw that as a broken image, since the path means nothing to a
     browser.
     - **The client asks, the server decides** (`files.image`, scope `read`;
       `server/src/replyImages.ts`). The path may be relative to the thread's folder,
       absolute, or a `file:` URL. Its real path must be inside the thread's folder or a
       system temporary folder (where agents save screenshots), it must be a regular file of
       at most 20 MB, and its first bytes must be those of a PNG, JPEG, GIF or WebP: a name
       or an extension proves nothing. SVG is not served: it is markup.
     - **The answer is a random address** (`/api/reply-images/<token>`, 144 bits, ten
       minutes), because an `<img>` cannot send the device's token. It names one file, is
       checked again when fetched (still the same real path, still an image), and is served
       with `nosniff` and `default-src 'none'; sandbox`.
     - **Remote images are never loaded** (the app's policy allows none, so an agent's reply
       cannot make the client call another server): a web address is drawn as a link that
       opens outside the app. `data:` and other schemes show only the description.
     - Until the address is known, and when the server refuses, the image's description (or
       its path) stands in its place. Markdown drawn outside a thread has no folder, so it
       shows descriptions only (`ImageLinks`).
     - `react-markdown` drops addresses it does not take for web addresses (a Windows path, a
       `file:` URL), so an image's address is passed through as written; `ReplyImage` never
       uses it as a source itself.
238. **An agent can show an HTML page in the thread (`show_page`).** T3 Code and the old
     CodeForge both let an agent answer with something drawn: a chart, a table, a small
     demo. Here it is a tool, not markup in the reply, so reply text still never becomes
     page markup (decisions 235, 236).
     - **The tool** (`server/src/agentTools.ts`): `show_page` takes `html` and an optional
       `title`. The page is stored by its content (`<data>/pages/<sha256>.html`, at most
       384 KB; `server/src/pages.ts`) and the internal command `thread.page` opens an item
       of the new kind `page` in the current run, with the page's hash, title and size.
       With no run the command is dropped and the tool says so. The tools' request body
       limit went from 64 KB to 512 KB to carry a page.
     - **Shown in a frame that can do nothing to the app** (`web/src/components/PageFrame.tsx`).
       The client asks `page.url` (scope `read`) for an address signed for ten minutes
       (`/api/pages/<hash>?exp&sig`, HMAC with a key made at start), because a frame cannot
       send the device's token. The frame is `sandbox="allow-scripts"` and the response
       repeats it in its policy, so the page runs with an origin of its own: no cookies, no
       storage, no reach into the app, no forms, no frames, no `fetch`.
     - **Scripts, styles, fonts and images may come from `https`**, as in T3 Code, so an
       agent can use a chart library from a CDN. `connect-src 'none'` keeps the page from
       sending anything with `fetch`; a page can still ask for an `https` address of its
       choosing and navigate itself away, which is what `open_preview` already allows an
       agent. One line (`PAGE_CSP`) makes pages fully offline if that is wanted.
     - **Theme and height cross by message** (`web/src/components/pageBridge.ts`). The
       server puts a base style and a small script before the agent's HTML. The page says
       when it is ready and how tall it is; the client answers with the theme's colours
       (`--bg`, `--card`, `--card-border`, `--text`, `--text-muted`, `--accent`), again when
       the theme changes, and sizes the frame to the page between 40 and 720 px. Nothing
       but colours is sent, and only numbers are read back.
     - **Kept while a thread names them**: pages no item names are removed after a day
       (`sweep`, at start and hourly).
     - **Budgets**: the text injected into agents is 1,280 B with the new tool, so its
       ceiling went from 1 KB to 1.5 KB (`notes/budgets.md`).
     - **Checked**: the store, the tool and the bridge by unit tests; the whole path by
       the ACP test, whose fake agent now calls `show_page` (`e2e/src/acp.test.ts`). By
       hand in the browser the item drew with its title, and with the `sandbox` attribute
       taken off for the check the frame took the theme and grew to its page (260 px). The
       pane used for hand checks never requests a frame that has the attribute, so the
       shipped frame itself was not seen loaded there; opened directly, the page runs with
       an origin of `null` under the response's own `sandbox`.

239. **A busy run's chip moves.** The chip under a live run (Starting, Connecting, Thinking,
     Running, Stopping) has a highlight that crosses its text every 2.4 s and three drawn dots
     after it that light up in turn (`.chip-busy` in `web/src/styles.css`). The dots are
     elements, not text, so no catalog carries an ellipsis for them and `run.stopRequested`
     lost its own ("Stopping"). A run waiting for the user's answer keeps a still chip
     (`runBusy` in `web/src/components/runActivity.ts`), because nothing is happening until
     they answer. With reduced motion the chip is its text and three still dots.

240. **A To-do module shows the folder's `TODO.md`.** The module (`todo` in `MODULE_SPECS`,
     `web/src/components/workspace/TodoPanel.tsx`) lists the `TODO.md` at the top of the
     thread's folder: each heading is a section, each bullet an item, nested bullets indented,
     wrapped lines joined. An item written `- [ ]` or `- [x]` has a box to tick; a plain bullet
     is shown without one and is not turned into one. A field at the foot adds an unticked
     item to the end of a section (the first, or the one picked), in that list's own bullet
     and spacing; with no file yet, the first item starts `TODO.md`. The palette's "Add a
     to-do item" (`todo.add`) puts the cursor in that field. The user asked for the
     module and said to go ahead without settling details, so these are my calls:
     - **The file, not a table.** The list is the file, so the agent reads and edits the
       same thing with its ordinary tools and it travels with the branch. A thread with its
       own worktree shows that worktree's copy, and an edit there is a change on that branch.
     - **The first file a client can write.** `todo.add` and `todo.setDone` need
       `files-write`; `todo.read` needs `read`. They take no path: the server finds
       `TODO.md` (any case) at the top of the folder, refuses a link that leads out of it and
       a file over 1 MB, and changes only the one line ticked or the lines added, so line
       endings and everything else stay as they were (`server/src/services/todo.ts`).
     - **An edit names the line it saw.** Ticking sends the item's line number and text. If
       the agent has since moved the line it is found by its text when that is unique;
       otherwise the edit is refused with `stale_order` and the list is read again. Edits of
       one folder run one after another on the server.
     - **Left out:** removing or rewording an item, ticking a plain bullet, a file elsewhere
       in the folder, and a tool for the agent (it edits the file). The list is read again
       when the folder changes (`workspaceVersion`), so an edit made outside CodeForge shows
       at the next run or git action, not at once.

241. **A compaction is shown as one, and is given the tool's silence bound.** A thread sat on
     "Connecting to Claude Code" and then offered Force stop. Claude Code's own session history
     showed why: at 360k tokens the CLI was compacting the conversation, which took 105 s and
     streamed nothing, so the watchdog's 90 s bound (04) ran out. Force stop killed the
     compaction, and the retry started it again from nothing. Now the Claude adapter reads the
     CLI's `system/status` message with `status: "compacting"` (`providers-claude/src/translate.ts`),
     the run's `startup` takes a second value, `compacting`, and the chip says "Compacting the
     conversation" (`run.compacting`). The compaction ends at the CLI's `compact_boundary`, a
     cleared status or the model's next answer, whichever comes first; the chip then goes back
     to connecting (no answer yet in the turn) or thinking. While `startup` is `compacting` the
     watchdog waits `toolSilenceMs` (10 minutes) before the no-response notice, as it does for
     a running tool (`core/src/watchdog.ts`). My calls:
     - **`startup` keeps its name** though a compaction can come in the middle of a turn: it is
       the one field for "running, with nothing to show", and a new field would need a new
       column and event for the same chip.
     - **The messages were recorded from CLI 2.1.340** with a typed `/compact` in a throwaway
       session: `system/status` with `status: "compacting"`, then `status: null` with
       `compact_result: "success"`, then `compact_boundary`. A test replays that order. An
       automatic compaction, the kind that stalled the thread, was not recorded: it needs a
       conversation near the window's limit.
     - **Left out:** Codex and ACP agents (neither reports a compaction in progress). The
       turn's cost after a resume, which this thread also showed wrong, is decision 242.

242. **A resumed conversation's first turn is charged its own cost only.** The same thread
     showed "≈ $41.485" on a turn of one command. Claude Code's `total_cost_usd` is a running
     total, and the adapter takes the difference between two results as the turn's cost. When
     a process ends, the CLI appends a `cost-state` entry to the conversation's file, and the
     next process to resume it starts counting from that figure; the adapter's last total
     started at 0 with each process, so the first turn after an idle close, a restart or a
     retry was charged everything the conversation had cost. Recorded with CLI 2.1.340: a
     session that ended at $0.008532 reported $0.010721 after the first turn of the process
     that resumed it. Now the server reads the last `cost-state` in the conversation's file
     before it resumes one (`claudeRestoredCost` in `server/src/providers.ts`, through the
     host's `restoredCost`), and the translator starts its last total there
     (`restoredCostUsd`). My calls:
     - **The CLI's file, not a figure of ours.** The baseline is read from where the CLI
       restores it, so the two cannot drift, threads from before this fix are right at their
       next resume, and nothing is stored. A rollback's fork has no `cost-state` and the CLI
       restores nothing for it (recorded: a fork's first total was the turn's own), which the
       same read gets right. The price is one more thing known about the file's format,
       beside what the Usage window reads (decision 229): if the entry is renamed, the cost
       is too high again after a resume and nothing else breaks.
     - **A total below the last one counts in full.** If the CLI does not restore what was
       read, its first total is the turn's own cost, not zero.
     - **A read that fails is logged and the turn runs,** with the old, too-high figure.
     - **Left out:** usage items already stored keep the figures they were given. In the
       thread that showed this, turns 6, 7, 16, 26 and 28 hold a running total.
243. **A question's options are kept as a list, and its card has no line saying there is a
     question.** Two things on the card for an agent's question (`AskCard.tsx`):
     - **An option with a comma in its label could not be picked.** The card held each
       question's answer as one string and found the ticked options by splitting it on
       `", "`, so "Flag off, admins only" was stored on a click and never shown as picked.
       Now each question holds the options picked and the text typed as separate things
       (`web/src/components/askAnswers.ts`), joined with `", "` only when the answer is
       sent, which is the form the agents already receive. The "Other answer" field shows
       what is held: for a question with one answer, picking an option clears it and typing
       clears the option; for one with several, the typed text is sent after the options.
       Before, typing there replaced every ticked option without unticking them.
     - **"The agent has a question." is gone from the open card.** It is the prompt both
       adapters give every question, under a badge that already says Question and above the
       questions themselves. The card shows the prompt for approvals only. The adapters
       still send it, and a closed question's one line still starts with it, since that
       line has no badge.
244. **A double-click on a tile's title bar folds it to that bar.** Asked for with a column of
     To-do, Commands and Terminal: fold one and the others take its height. A double-click on
     the title or a tab folds the tile, and another opens it; the palette has "Collapse …" and
     "Expand …" for each tile, since a double-click has no keyboard. My calls:
     - **Per device, like a hidden side (decision 194).** The folded tiles are kept in this
       browser (`codeforge.foldedTiles`) and the saved board never changes, so nothing was
       added to the contracts or the server. `foldBoard` in `web/src/board/folds.ts` draws
       the board from the saved one, after `showBoard`.
     - **Only heights change.** A folded tile keeps one row. The tiles below grow up into
       the rest; a bar under a tile drops to the bottom so that tile grows down; bars next to
       each other gather, at the top when a whole stack is folded. No tile changes its
       columns or passes another, and cells that were empty stay empty, so a full-height
       tile folded alone leaves canvas under its bar.
     - **The bar's row is 34 px, not a twelfth of the board.** The grid's rows are set per
       row while something is folded, so tiles in other columns that cross that row shift by
       a few pixels. Where an open tile has only that row, the row keeps its height and the
       bar fills it.
     - **The chat does not fold,** and Edit layout shows every tile open, as it shows every
       side. While a tile is folded the gaps do not resize tiles (decision 218), for the
       reason they do not with a side hidden: what is drawn is not the saved board.
     - **A folded tile's module is not mounted,** as with a tab that is not showing.
       Anything that brings a module forward (`reveal`) opens its tile.
     - Stacked below 640 px, a folded tile is its bar and the tiles below move up.
245. **How a device reaches this server is the first step of Pair a device.** Asked for: the
     Devices page showed Tailscale, Twingate and the SSH tunnel all at once, each with its
     steps. The page now lists devices only. Pair a device opens on the ways in, one line each
     saying where it stands on this computer; picking one shows its steps alone, with Back,
     Check again and Continue to the code (`web/src/components/settings/ConnectionPicker.tsx`).
     My calls:
     - **"This network" and "Another way" go straight to the code.** The first is listed only
       when the server listens on the network and has an address; the second is for a device
       that can already open CodeForge (a tunnel of the user's own, or one set up before).
     - **If the server cannot say how it is reachable, the dialog goes to the code,** as
       before the picker existed.
     - Twingate's opening paragraph is gone; its one-line hint in the list says the same.
246. **New threads start from defaults: a model, a mode and a folder, for the server and per
     project.** Asked for: the first item of the order taken from T3 Code's settings
     (`TODO.md`), built the way T3 Code does it (design in
     `docs/superpowers/specs/2026-12-08-thread-defaults-design.md`). Settings → Threads sets
     the default model (account, model, effort), a fallback model, the permission mode, where
     new threads start (the project folder or a new worktree) and the worktree location
     (`worktreeBaseDir`, which nothing read before). A project's ⋯ menu opens Project settings
     with the same three, each "Use the server's setting" until set; it replaces the menu's
     "Default account" select, whose account is now the project default's account
     (`project.setThreadDefaults`, column `thread_defaults`, migration 22). With nothing set, a
     new thread is made as before. My calls:
     - **The server decides, in `decideThreadCreate`** (`core/src/decide/newThread.ts`), so
       the plus button, Mod+N, Add project and schedules agree. The account: one picked on
       purpose (a named account in the footer picker, ⋯ → New thread with X, a schedule's),
       else the project's default, the server's, the open thread's (sent as `openInstanceId`,
       a hint), the server's own choice; each only when enabled and available. The default's
       model and effort come only with its own account, and a model the catalog no longer
       lists is dropped.
     - **The fallback replaces any account not picked on purpose** that has a reached limit
       whose reset is still ahead, when the fallback's own account is usable and not limited.
     - **The mode is capped by the device.** The connection sets `modeCeiling` on every
       `thread.create` to the device's ceiling, and a device cannot make a mode above its
       ceiling the server's or a project's default (`settings.set`, `project.setThreadDefaults`:
       `ceiling_exceeded`), so threads made later by schedules or other devices stay within
       what the device that chose the default may use.
     - **A defaulted worktree gets the branch `codeforge/<last 8 characters of the thread
       id>`;** on a project without git it falls back to the project folder (the thread's
       worktree becomes null). One asked for on purpose still fails as before. The ⋯ menu
       offers "New thread in the project folder" while new threads there start in a worktree.
     - **Schedules keep the project folder,** a worktree per run would pile up, and take the
       model and mode defaults.
     - **The footer's "Same as the open thread" reads "Default (account · model)"** while the
       server has a default model; a named account there still overrides it on this device.
     - With a worktree location set, worktrees go in `<location>/<project folder name>/<branch>`.

247. **Nothing in the timeline opens and shuts by itself.** A running command's row used to
     start open and close when it finished, a group of tool calls was open while one ran even
     where the device folds them, and a subagent's nested work showed while it ran. The first
     command of a run flickered open and shut, and the user asked for tool calls collapsed
     until opened. Now a command's output and a subagent's work start closed and open on a
     click, and a group follows the device's setting (decision 223) the same while one runs as
     afterwards (`groupOpen` lost its `running` argument). A folded group with a command still
     running shows the "running" chip on its line. "Keep tool calls expanded" stays on unless
     turned off: it lists the rows, it does not open their output.
248. **"Add Claude account" is back in the sidebar's account menu.** Asked for: the account
     switching of the earlier CodeForge. Most of it was already here: the "New threads use"
     menu (decision 226) and moving a thread to another account (decision 89). What decision
     226 left out was its "Add Claude account", which this brings back: under a line at the
     foot of the menu, and in the palette (`account.addClaude`). A dialog asks for a name and
     shows the config folder the account will get (`instance.proposeHome`). Continue adds it,
     and the sign-in terminal opens with the login command typed. Once the sign-in check
     passes, the dialog says who is signed in, and Done makes the account the one new threads
     start on in this browser. My calls:
     - **Only admins see it, and only while Claude is available on the server.** Adding an
       account and its sign-in terminal are admin-only already.
     - **"Finish later" keeps the account.** It stays on the Accounts page, where Set up signs
       it in.
     - **The dialog finds the new account by its config folder** (`addAccountStep`), since
       the command's answer does not carry the new id.
     - The terminal part of the Accounts page's Set up dialog is now `SignInTerminal`, shared
       by both. It closes its terminal and checks sign-in when it goes, as Set up did.
     - Codex and ACP agents still go through Settings → Accounts, as before.
249. **The account menu checks the account new threads start on; "Same as the open thread" is
     gone.** Asked for: the user found the row says nothing, since without a pick a new thread
     always takes what the defaults give. The menu now lists the accounts alone and checks the
     one a plain new thread would start on (`defaultAccount`, in the server's order: the
     current project's default, the server's, the open thread's, then Claude, Codex or any),
     marked "Default", or "Default · model" when the server's default model applies. The button
     shows that account's icon. My calls:
     - **Picking the Default account follows the defaults again;** picking any other picks it
       on purpose, as a named account did before (decision 246). So the old "same" choice is
       still there, as the account the defaults give.
     - The current project is the open thread's, or the first in the list, as for the + in the
       sidebar's header.
250. **A module goes in between two tiles: drag it onto the border between them and they make
     room.** Asked for: dropping a module between two stacked tiles was hard, because the drop
     only swapped, slid or split one tile. Now, while arranging, the gap between two tiles and
     a little way into each (a quarter of a track, 8 to 16 px, `seamAt`) is a drop target, for a
     tile being moved (`insertTile`) and for a module dragged in from the Add bar
     (`{ how: "insert" }`). The ghost shows where it lands. My calls:
     - **Between stacked tiles it takes a third of their two heights,** at most its own height
       and at least its minimum, as if it were the third in the stack. Each side gives rows in
       proportion to its height. Less when they cannot spare that.
     - **The band is as wide as the tiles it cuts into.** In one column the stack grows by one.
       Where the line runs under tiles of different widths, the band widens until it holds them
       whole, so it can become a full-width row. Between side-by-side tiles it is the same on
       the board turned over: a new column.
     - **A tile that moves leaves its cells to its old neighbours** (`growInto`), as a dock does.
     - **The border wins over a header and a split** where it can take the drop; where it
       cannot (a tile runs across the line, or no room), the drop behaves as before. The board's
       own edges still dock.
251. **Each account wears a mark on the corner of its provider's logo.** Asked for: threads on
     Claude Code Personal and Claude Code Work looked the same, and the letters beside the logo
     came from the whole name, so both read CC. As in the earlier CodeForge
     (`ProviderInstanceIcon`), the logo stays and a small chip sits on its lower-right corner,
     in the account's colour when it has one (`web/src/components/AccountIcon.tsx`). It shows
     when another turned-on account has the same logo, or the account has a colour or mark of
     its own. It appears on thread rows, the rail, the account menu, the composer's account
     picker, Settings → Threads, Project settings and Settings → Accounts, where it always
     shows. Design in `docs/superpowers/specs/2026-12-09-account-badge-design.md`. My calls:
     - **By default the mark is letters from the account's own name,** the provider's left out
       (`accountLetters`): Claude Code Personal is PE, Claude Code Work is WO. Two words give
       their initials. A name with nothing of its own, like the first "Claude Code", uses its
       whole name (CC).
     - **The Edit form's Mark field** sets one or two letters, one emoji, one of 24 line icons
       (`ACCOUNT_ICONS`; the set loads only where one is shown or picked), or an image
       (`instance.update` `mark`, column `mark`, migration 23).
     - **An image is cut square and shrunk to 64 × 64 PNG in the browser,** then uploaded by
       an admin device (`POST /api/account-icons`, at most 256 KB). The server keeps it only if
       its first bytes are PNG, JPEG, WebP or GIF, never SVG, in the data folder's
       `account-icons/`, named by the SHA-256 of its bytes. `GET
       /api/account-icons/<name>` needs no sign-in, as an `<img>` cannot send one: only someone
       who has the picture can know its name. It is served with `nosniff` and a sandboxing
       CSP. Images no account wears are deleted when the server starts.
     - **Two accounts of one provider cannot share a name,** whatever the letter case
       (`account_name_taken`). Adding a second account of a provider needs a name: the add
       forms no longer fill in "Personal".
     - **The badge's few style rules are inline,** because the stylesheet is exactly at its
       12 KB budget. The Mark field reuses the Usage window's tab buttons.
     - **Settings → Accounts now loads when first opened** (`lazyRouteComponent`), the one
       route that does. The form code otherwise put the first load 1.7 KB over its budget.
     - `kindLabel` moved to `settings/kinds.ts`, so the badge does not import the Accounts
       page.
252. **Usage and Context are one module, Usage, and it shows a glance at usage.** Asked for: the
     two modules looked thin, and Usage limits could sit empty (`LimitMeters` drew nothing when
     the account's windows had all reset). Now the Usage module (`web/src/components/UsageGlance.tsx`)
     shows the past 24 hours' cost across the accounts in large type with their tokens and a small
     line of the cost by hour, which opens the Usage window (`usage.open`), then one row per bar:
     the thread's context, then each usage window of the thread's account, as name, bar, share
     and a muted detail (tokens of the window, or when it resets, `until(…, "narrow")`). My calls:
     - **It asks `usage.summary` for one day when shown and every two minutes after.** The
       server's history cache keeps that cheap; a failed request leaves the figure as it was.
     - **The context kind is gone.** A saved board's Context module becomes Usage when the board
       has no Usage, and is dropped beside one (`JOINED` in `web/src/board/grid.ts`), as Git was
       for Changes (decision 231). The Tiles and Columns presets give the one tile the room the
       two had. Usage's default size is 3 × 3; its minimum stays 2 × 1 so saved boards still fit.
     - **Its layout is inline styles,** as the stylesheet sat exactly at its 12 KB budget; the
       stylesheet gained only the rule that drops the detail column under 240 px, paid for by
       two rules nothing used (`.provider-chip`, `.menu-field`). It loads with the board's other
       lazy modules, keeping the usage helpers out of the first load.
253. **The module is called Usage & context, and its Context row always shows.** Asked for: the
     module to read as usage and context both. Before the agent reports its context, the row
     stands with an empty bar, a dash and "not reported yet" (`glance.contextNone`), so the
     tile never looks like usage alone. The kind stays `usage`, so saved boards keep it. The Tiles
     layout gives it three rows, so the Context row is in view, and the terminal one fewer.
254. **Usage & context is progress bars only.** Asked for: bars like Claude's own usage page,
     "but better", and no cost line (the Usage window keeps the cost). Each row is the name with
     a muted line under it (when the window resets, or "84k of 200k"), a thin bar and
     "43% used": Context first, always, then each usage window of the thread's account, and a
     "See all usage" link that opens the Usage window. The better part: a window's bar carries a
     mark where its time stands (`limitPace`), so spending ahead of the window shows at a glance,
     and bars turn amber at 80% and red at 90% (10). Rows are a wrapping flex line, so under
     about 240 px the bar and share drop below the name (later the muted line went under the
     whole row, so "Resets Sun 10:00 AM" never squeezes the name); the module no longer asks
     `usage.summary`, and the stylesheet rule for narrow tiles is gone.
255. **A model's own weekly window is named for its model.** Asked for: the bars to follow the
     windows each account really has, as some Claude accounts have no 5-hour window. They
     already did: the module shows only the windows the CLI reported in the account's latest
     session (`rate_limit_event`), which replace the account's stored ones. What was missing:
     Claude's per-model weekly window (`seven_day_opus` and the like) was called "Weekly", the
     same as the main one. It is now "Weekly · Opus" (`windowName`, `limits.weeklyModel`).
256. **Claude accounts' usage windows come from Anthropic, as on claude.ai.** Asked for: real
     usage numbers. The CLI's `rate_limit_event` names a window and its reset but gives the
     share only near a threshold, so weekly-only accounts mostly showed no bar. Now the server
     asks `GET https://api.anthropic.com/api/oauth/usage` (header `anthropic-beta:
     oauth-2025-04-20`), the endpoint claude.ai's usage page uses, for each enabled, available
     Claude account not marked signed out (`server/src/usage/claudeLimits.ts`). My calls:
     - **The token is the CLI's own,** read where Claude Code keeps it: the macOS keychain item
       `Claude Code-credentials`, or `Claude Code-credentials-<first 8 hex of the config
       folder's SHA-256>` for an account with its own folder, else `.credentials.json` in that
       folder. It is never stored, logged or refreshed: refreshing would replace the token the
       CLI holds. An expired token is skipped until the CLI renews it.
     - **Every 5 minutes, and after a turn ends** (at most once a minute), off for tests and
       replay-only runs (`claudeLimits` server option, on in `main.ts`). This is the server's
       second request to the internet on its own, after model prices.
     - **Only windows the answer gives a share for are kept** (`five_hour`, `seven_day`,
       `seven_day_<model>`), so a weekly-only account shows only its weekly bar. A model's share
       of the weekly limit, which claude.ai shows as its own bar ("Fable", up to 50% of the
       week), comes only in the answer's newer `limits` list (`weekly_scoped`, with the model's
       display name); it becomes `seven_day_<model>`, named "Weekly · Fable". The answer
       replaces the account's windows (internal `instance.limits`, unchanged → no event).
     - **A turn's own report merges into them** (`mergeLimits`): a window it names without a
       share keeps the fetched share; one it does not name stays until it resets. Before, a
       turn's report replaced them all.
     - A failed or odd answer changes nothing and is logged at debug level.
257. **Every timeline row starts with an icon, and Settings can change it.** Asked for: rows of
     the agent's work all looked alike, and a command labelled with its description ("Map cap
     report table state…") read like a subagent. Now each row wears an icon for its kind
     (`web/src/components/rowIcons.ts`): a terminal for a command, a terminal window for
     "Ran N commands", a light bulb for reasoning, a robot for a subagent, a file and pencil for
     file edits, and for tool calls one per sort of tool by its name (`toolSlot`): reading,
     searching text, finding files, web search and fetch, to-dos, plans, questions, skills, MCP
     tools (`mcp__…`, Codex's `server: tool`), images, and a wrench for any other. My calls:
     - **The icon comes first and the open/close chevron after the label,** so every row's icon
       stands in one column whether it opens or not.
     - **Settings → Appearance → Timeline → Row icons** lists the 17 kinds with their icons;
       clicking one opens 24 icons to pick from, None and Default. The choice is this device's,
       kept in the browser like the other timeline options (`codeforge.rowIcons`); unknown
       entries are dropped when read.
     - **The icon drawings load apart from the first script** (`RowGlyph` in `iconSets.tsx`,
       the account icons' lazy chunk, decision 251): with them in it, the first load was 1.2 KB over its
       budget. Until they arrive a row keeps an empty icon's room, so nothing shifts.
     - Layout is inline styles, as the stylesheet is at its budget.
258. **Lazy chunks count against the desktop package's file budget.** CI's Linux package failed
     at 46 files against a ceiling of 45: each lazily loaded web chunk is a file in the package,
     and the Usage & context module (`UsageGlance`) and its shared `usageView` chunk had added
     some. Rather than raise the ceiling, the chunks merge:
     - The row icons share the account icons' chunk (`accountIconSet.tsx` became `iconSets.tsx`).
     - `UsageDialog.tsx` re-exports `UsageGlance`, and the board loads the glance from there, so
       the dialog, the glance and what they share are one chunk.
     - The web client went from 16 files to 13; the entry script is 279.8 KB (budget 280).
     - When adding a lazy chunk, check `ls packages/web/dist/assets`: Linux allows 45 files,
       Windows 60, macOS 90.
259. **The desktop packages build on demand.** Asked for: Actions minutes on a private repository
     are paid, and every push ran three package jobs besides verify, two of them on macOS and
     Windows runners, which use minutes fastest. Now a push (and a pull request) runs only the
     verify jobs; the package jobs (`package-windows`, `package-macos`, `package-linux`, with
     their payload budgets and `--smoke` tests) run only when the workflow is started by hand,
     `gh workflow run ci.yml`. The cost: a package problem such as decision 258's file count shows
     only on such a run, so start one after changes to the desktop shell, lazy web chunks or
     dependencies, and before a release.
260. **CI runs only when started by hand.** Asked for: the user does not want to pay for Actions.
     The organization is on GitHub's Free plan with a $0 Actions budget that stops usage rather
     than charges, so nothing was billed, but December's pushes had used about half the month's
     free minutes in nine days (macOS and Windows runners count several times a Linux minute).
     Pushes and pull requests no longer start the workflow; `gh workflow run ci.yml` runs all of
     it, verify on three systems and the three desktop packages. This replaces decision 259's
     on-demand packages. The workflow's header says what to add back to run on every push again.
261. **The new-thread account button keeps one icon until an account is picked.** Asked for: the
     user found the sidebar foot's button changing its logo from thread to thread, which the
     earlier CodeForge never did. As there, the button shows a people icon while the defaults
     decide (no account picked), and a picked account's logo with its mark always on. The menu is
     unchanged (decision 249): it still checks the account a new thread would start on, and its
     tooltip names it. `Picker` takes a `buttonIcon` for an icon that is not the chosen option's.
262. **The To-do module has a search.** Asked for: the user wanted to find items inside the module.
     A field above the list (shown once the file has items) narrows it as you type, in the client
     only (`web/src/components/workspace/todoFilter.ts`): every word must appear in an item's text,
     in any case and order; a matching heading keeps its whole section; a nested match keeps the
     items it sits under so it reads in its place; sections left empty drop out. Escape clears the
     field, and the palette's "Search the to-do list" (`todo.search`) focuses it. Ticking a box
     while searching works as before; the list is read again and stays filtered.
     - **Budget.** The search took the entry script to 280.3 KB, over its 280 KB ceiling. The
       To-do module's body now loads on demand from the Usage chunk (`UsageDialog.tsx` re-exports
       `TodoPanel`, as it does `UsageGlance`), so no file is added to the packages (decision 258).
       The entry script is 279.2 KB; the module shows a moment later on first load.
263. **A thread moved to another account of the same provider keeps its conversation.** Asked
     for: switching a thread between two Claude accounts warned that the conversation would start
     over with a summary, which the earlier CodeForge never made the user do. Decision 89 kept
     the native conversation only for accounts on one config folder; the earlier app's Codex
     "shadow home" shared one history folder between logins, but it too started over between
     Claude folders. Now the conversation is carried between folders:
     - **The rule** (`contracts/src/accounts.ts`, `continuesConversation`): the same provider
       continues the conversation (Claude Code and Codex from any folder, any other kind from the
       same folder); another provider still hands over with a summary and asks first.
       `thread.setInstance` moves the thread's native session id to the new account.
     - **The carry** (`server/src/conversations.ts`): Claude Code keeps a conversation as
       `<config>/projects/<project>/<id>.jsonl` (with subagent transcripts in `<id>/` beside it),
       Codex as `<home>/sessions/<y>/<m>/<d>/rollout-…-<id>.jsonl`. Before an account resumes or
       forks a conversation (a rollback), the newest copy across all of that provider's account
       folders, by time of change, is copied into the account's own folder at the same relative
       path, keeping its times, through a temporary name and a rename. So a thread that comes
       back to an account whose copy is older gets the newer one. A failed carry is logged and
       leaves the account's own copy (or none, which is the lost-conversation path, decision 107)
       to decide. Codex resumes the carried file by its `path`; checked live with Codex 0.173:
       a rollout copied into a fresh `CODEX_HOME` resumes by its id too, with nothing indexed.
     - **One folder, one account.** Two accounts of a provider can no longer share a config
       folder (they would share a sign-in and a history): `instance.add` and `instance.update`
       refuse it (`account_home_taken`), comparing folders without letter case or a trailing
       separator; no folder is the CLI's default. Before the core sees a folder, the connection
       expands `~`, makes it absolute and stores the CLI's default folder (`~/.claude`,
       `~/.codex`) as none (`normalizeHome`). Accounts already sharing a folder stay as they are
       until edited.
264. **A run stopped by a usage limit can go on with another account at once.** `run.retry` takes
     an optional `instanceId`: the idle thread moves to that account first, as
     `thread.setInstance` does (so the conversation carries, decision 263), and the run retries
     without waiting for the old account's reset. Beside "Retry when it resets", the run's footer
     offers "Retry on <account>" for the account `retryAccount` picks
     (`web/src/components/retryAccount.ts`): on, available, not limited itself, the same provider
     first, else another provider's, which asks first as a switch does. The palette has "Retry the
     last run on another account" (`run.retryOnAccount`). Nothing switches on its own.
265. **Codex accounts' usage windows are read between turns.** Before, a Codex account's meters
     changed only when one of its turns reported them. The loop that reads Claude accounts every
     five minutes and after turns (decision 256) now also reads each signed-in Codex account
     through its own CLI: a short `app-server` with the handshake and
     `account/rateLimits/read {excludeResetCreditDetails: true}`, no thread (05 rule 4)
     (`providers-codex` `readCodexLimits`). Checked live: it returned the account's weekly window.
266. **A thread's terminals run as the thread's account.** A terminal opened in a thread, and a
     project action's terminal, get the thread's account's config folder (`CLAUDE_CONFIG_DIR` or
     `CODEX_HOME`) in place of any the server has, and neither when the account uses the CLI's
     default (`threadShellEnvironment`). So `claude` or `codex` typed there signs in, resumes and
     counts usage as the account the thread runs on. Nothing else in the shell's environment
     changes.
267. **The Usage window splits by account.** Decision 229 split by provider only, since a CLI's
     history does not say which account wrote it. Now:
     - A history folder's requests count under the account that folder belongs to (with one
       account per folder, decision 263; the CLI's own account over an ACP wrapper reading the
       same default folder).
     - A conversation carried between accounts is in both folders, so a request made during one
       of CodeForge's runs counts under the account that ran it: the run's start and end, matched
       to the conversation by the thread's stored native session id (`store.usageRuns`, `byRun`).
       Requests are still counted once (keyed across all folders, decision 229).
     - A run's usage item now records its account (`instanceId` in the payload), since a thread
       can move; older items fall back to the thread's account.
     - Buckets carry `account`, the summary lists each account's sessions, and the breakdown has
       an Account choice beside Model and Day. A removed account, or one not known, shows as
       "Account not known".
       The entry script is 279.7 KB of its 280 KB budget after these changes.
268. **The Usage window shows one account at a time when asked.** Decision 267's Account
     breakdown listed each account's total, but the headline, chart, totals, cost by type and
     model breakdown still added every account together. The window's header now has an account
     picker ("All accounts", then each account with requests in the period, by name; shown only
     when there is more than one). Picking one narrows every figure to that account's requests
     (`usageForAccount`, done in the client from the same summary, so nothing is read again), and
     the breakdown drops its Account choice. A picked account stays picked across periods, and
     shows the empty note in one where it did nothing. So that its sessions sit under the right
     provider, the summary's `accounts` now carry `provider`: a session is counted per account
     and provider, which keeps an unknown account's Claude and Codex sessions apart.
269. **ACP models also come from the older `models` state.** OpenCode (1.3.9) sends no `model`
     config option: its models come as `models.availableModels` and are set with
     `session/set_model`, a part of ACP still marked unstable. The adapter now reads that state
     when there is no `model` config option (the option wins when both come). OpenCode lists each
     effort as a model of its own, `<model id>/<effort>`; an id whose part before the last slash is
     itself a listed model folds into that model's efforts, and choosing a model and effort sets
     the joined id. No effort means the model's own default. Checked live against OpenCode with
     Amazon Bedrock set up: 538 ids became 212 models (174 on Bedrock), and OpenCode confirmed
     `set_model` with the model and its `high` variant.
270. **Settings and Schedules load on demand.** The entry script had reached 279.7 KB of its
     280 KB budget (decision 267). Measured from a source map, its biggest parts are React DOM,
     zod, the router, the English catalog and the Markdown renderer, all needed to draw a thread.
     What it held that the first screen does not need: the Settings pages (General, Threads,
     Devices with its QR code generator, Appearance with the theme importer, Keyboard shortcuts)
     and Schedules. Each route now loads its page through `lazyRouteComponent` from the Accounts
     page's chunk, which re-exports them, so no file is added to the desktop packages (decision
     258); the parts the shell uses itself moved out of them: the theme swatch, name and tokens
     to `theme/swatch.tsx` (the theme picker), the mode and start choices and `SettingRow` to
     `settings/settingRow.tsx` (Project settings). The entry script is 263.4 KB; a Settings page
     shows a moment later the first time one is opened. The scripts in all are 398.7 KB of
     400 KB: splitting adds a little, and the total counts both language catalogs and the
     terminal (82.5 KB), which load only when needed.
271. **Language catalogs are budgeted on their own.** Asked for: the total of all scripts was at
     398.7 KB of 400 KB (decision 270), and it counted the Spanish catalog, which a client fetches
     only when Spanish is chosen; English is in the entry script. `scripts/check-web-budget.ts`
     now finds the catalogs from `web/src/i18n` (each `xx.ts` but `en.ts` becomes an `xx-<hash>.js`
     chunk) and checks the largest against its own ceiling, 24 KB ("lang js"), as the code
     highlighter and diagram renderer have theirs (decisions 235, 236). Measured: app scripts
     382.2 KB of 400 KB, the Spanish catalog 16.5 KB.
272. **Connectors: a Claude account's claude.ai connectors, listed and switched per account.**
     Asked for: use the connectors the user has in Claude Desktop. They belong to the claude.ai
     account and the Claude CLI fetches them itself, so Claude threads already had them (decision
     43, `settingSources: []` notwithstanding); CodeForge showed nothing and could not turn one
     off. This is decision 43's per-account setting. Design and plan:
     `docs/superpowers/specs/2026-12-09-connectors-design.md`,
     `docs/superpowers/plans/2026-12-09-connectors.md`.
     - The user chose: on unless turned off. I recommended off until turned on, since in Full
       access an agent calls them without asking; the section's hint says so.
     - Checked live (CLI 2.1.341, SDK 0.3.337) before building: `deniedMcpServers` by
       `serverName` at start leaves a connector out of the list; `disableClaudeAiConnectors` at
       start leaves none; `mcpServerStatus()` answers empty at first and lists the connectors a
       few seconds later, before any turn, with `scope` and `source` both `claudeai`;
       `toggleMcpServer` turns one off (`disabled`) and on again in a running session.
     - The account keeps `connectors` (name and state only, from its last session; the adapter
       reads them at 3, 10 and 30 seconds and after every turn, reports an empty list only after
       a turn and nothing while all are off) and `connectorsOff` (`instance.setConnectors`,
       admin, Claude accounts only). Migration 24.
     - Sessions start with the off ones denied. Open sessions are switched connector by
       connector, all off and on included: the CLI reads its own all-off switch only at start.
       A session that refuses a switch keeps its connectors until it ends; the hint says changes
       may apply from the next session, where the design had a notice (notices belong to a
       thread, a switch to an account).
     - The account dialog shows the section for Claude accounts, built from existing classes:
       the CSS budget had no room (12.0 of 12.0 KB).
     - Not done: signing in to a connector (claude.ai), Codex and ACP agents, local MCP servers
       from other apps' configs, reading the deny list in `~/.claude/settings.json`.
273. **The shared schemas use zod/mini.** Asked for, to make room in the web client's scripts.
     Classic zod's schemas carry every method (`.optional()`, `.min()`, `.extend()` …) whether
     used or not, so a bundler cannot drop them: it was 25 KB of the entry script. zod/mini has
     the same schemas and checks as functions (`z.optional(s)`, `s.check(z.minLength(1))`,
     `z.extend(s, {…})`), which the bundler keeps only when used. Every schema in `contracts`
     was rewritten by a codemod; what they accept is unchanged, and all tests pass unedited.
     The server keeps classic zod for its own schemas (config, data folder); its helpers that
     take a contracts schema now type it as `z.core.$ZodType` and parse with `z.safeParse`.
     Error messages the server returns (an agent tool's bad arguments) stay English, since its
     classic import loads zod's English locale for both. The package boundary check refuses
     classic `zod` in `contracts`, `core`, `client-runtime` and `web`. Measured: entry script
     263.4 → 245.6 KB, app scripts 382.2 → 365.2 KB.
274. **A server that cannot start lets go of everything first.** Found while testing decision
     273: a second server on a port already in use crashed with "statement has been finalized"
     instead of saying the port was busy. Startup checks each account in the background (a CLI
     or ACP agent probe, which spawns a process); when listening then failed, the error path
     closed the database while those checks were in flight, and their answers read it. The
     sweep timers and the agents' loopback tool server, also started before listening, were
     left running too. Now startup keeps a list of what it has set going and undoes it, newest
     first, before closing the database: the provider registry and the process tracker each
     gain `close()`, after which a late answer is dropped (`refreshHealth`, `checkAuth`,
     `refreshCatalog` do nothing) and an exiting process stays recorded (the next boot's
     `reapSurvivors` forgets it). A normal shutdown closes both too. The server now prints
     `listen EADDRINUSE …` and exits with code 1 at once.
275. **An MCP module lists the thread's servers and lights the one in use.** Asked for: a module
     that lists the MCP servers and their state and shows when one is being used; the user picked
     the "server list" of three mockups (a list, a node map, activity lanes). It uses only what
     the client already has, so no contract or server change beyond the module kind:
     - CodeForge's own tool server, always first; the thread's account's claude.ai connectors,
       through the account dialog's `connectorRows` (so an off one shows as off); and any other
       server that only the thread's calls name, as "agent".
     - Calls are the thread's `tool-call` items named `mcp__server__tool` (Claude) or, on a Codex
       account only, `server: tool`: an ACP agent's tool titles have that shape too. A connector
       matches its calls by its name with what is not a letter, digit, `_` or `-` turned into `_`,
       as Claude names the tools (`claude.ai Gmail` → `claude_ai_Gmail`).
     - "In use" is a call still running: its row glows, a light crosses it and it shows the tool
       and a timer. The order does not change while calls come and go; off servers go last.
     - Each row has a short line of its last 12 calls (height by duration, red failed) and opens
       on the last 5. Counts cover the history the client has loaded.
     - The panel loads from the Usage chunk, as the To-do module does (decision 262).
     - Not shown: servers from the user's own Claude or Codex configs (sessions do not load them,
       decision 43), a connector's tool list (not kept, decision 272), switching a connector
       from the module (the account dialog does that).
276. **Each MCP row charts the project's calls to its server, by tool.** Asked for: a chart in the
     module's rows of which MCP servers the project uses. A first try drew one bar split by server
     above the list; the user turned it down as not the design they picked (mockup A), so the
     numbers live in the rows' own chart instead. The client holds only the open thread's items,
     so a new read-only service, `mcp.usage` (scope `read`, by thread), counts the tool calls of
     every thread in the thread's project, archived ones included, by tool name: `mcp__…` names,
     and `server: tool` names on threads whose account is Codex. It sends names and counts only,
     at most 500. Each row's chart is one bar per tool of that server, rising to the most used,
     with a red bar for its failures and the tool running now in the accent; under it, the
     project's count ("7 calls · 1 failed"). Until the counts arrive a row shows its thread's.
     They are read again whenever a call in the open thread starts or ends. A thread that moved
     accounts counts under its current account's kind. Matching the mockup also brought: "1 in
     use" in the tile's title bar (a module may now add to its title bar, `head` in `MODULES`),
     bold counts in the summary, tinted logos only for connected servers, and "off" for servers
     turned off.
277. **An MCP row stays lit for five seconds after a call.** Asked for: make the row glow when a
     server is used. It already glowed while a call ran, but most calls end in milliseconds, so
     nobody saw it. A row now also lights when its last call ended less than five seconds ago,
     with the same look as a running call, the mockup's: a tint from the left, the accent bar and a
     light crossing the row. It holds for three seconds, then fades over the last two (no moving
     light for people who ask for less motion). A first try lit the whole row with a solid inner
     glow; the user asked for the mockup's shine instead. The
     module's clock ticks fast until the afterglow ends, then goes back to twice a minute.
278. **The branch chip opens the repository's branches.** Asked for: click the branch in the
     Changes module and see the other branches. The chip is a button now; its menu lists the
     local branches, then the remote ones with no local branch of the same name, each newest
     first with the age of its last commit, and a filter once there are more than eight. A
     click checks the branch out (`git.switchBranch`, scope `run`); a remote one becomes a
     local branch that tracks it. A switch is refused while a run is going or queued, with
     uncommitted changes (the menu says to commit first rather than carry the agent's work to
     another branch), during a merge or rebase, for a branch checked out in another worktree
     ("in another worktree"), and in a thread's own worktree, which stays on its branch. Only
     names the list holds are checked out, and the post-checkout hook is held to the same
     approval as a commit's hooks. The thread gets a notice either way. The palette has
     "Switch branch", which opens the menu.
279. **The branch menu fetches, makes branches and commits before a switch.** Asked for: all
     the improvements offered after decision 278, with the design kept good. A filter field and
     a fetch button (`git.fetch`, `fetch --prune origin`, scope `run`) head the menu, and typing
     anywhere in it goes to the filter; Enter there takes the first branch it leaves. The last
     three branches checked out (from the reflog) come first under Recent, then Local and
     Remote. Each row has its last commit's subject under the name, "↑2 ↓1" against its
     upstream, and a "merged" tag when a merge brought it into the default branch (origin's
     HEAD, else `main` or `master`); a branch whose tip is on the default branch's first-parent
     line is only behind it, so it is not called merged. "New branch…" at the menu's foot names
     a branch made where the folder stands (`git.createBranch`): uncommitted changes come
     along, the usual way to move work begun on the wrong branch. With uncommitted changes,
     picking a branch opens the commit box ("Commit, then switch to …") instead of refusing;
     the switch follows the commit, and if it fails the commit stays made and the strip says
     why. The palette has "New branch" and "Fetch branches".
280. **Local MCP servers: a Claude account uses the servers set up here for Claude Code and the
     Claude desktop app.** Asked for: a Unity project's thread could not reach the Unity editor,
     whose MCP server is set up only in the Claude desktop app; CodeForge's sessions start with
     `settingSources: []` and only their own tool server, so no server from any file reached them.
     The user chose to read both apps' files where they are, and off until turned on (local servers
     start a program in every session). Design and plan:
     `docs/superpowers/specs/2026-12-10-local-mcp-servers-design.md`,
     `docs/superpowers/plans/2026-12-10-local-mcp-servers.md`.
     - Read only, on the server's machine: the top-level `mcpServers` of `~/.claude.json` (the
       machine user's home, not an account's `homeDir`) and of `claude_desktop_config.json` (macOS
       `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux
       `~/.config/Claude/`). Read at startup, when an account is added or changed, and whenever a
       Claude session opens, so an edit shows
       from the next thread (`server/src/mcp/localServers.ts`). stdio, http and sse entries; what
       cannot run is dropped; a broken file gives none and one warning naming the file.
     - A desktop server whose name Claude Code uses gets `_desktop` (`scialign_desktop`); a server
       named `codeforge` is dropped. At most 100, by name.
     - Accounts keep `localMcp` (name, source, local or remote, and the state their sessions last
       read) and `localMcpOn` (`instance.setLocalMcp`, admin, Claude accounts only). Migration 25.
       Commands, URLs, env values and headers stay in the server's memory
       (`server/src/mcp/localMcpState.ts`) and go only to the CLI.
     - Checked live (CLI 2.1.341, SDK 0.3.337) before building: servers passed in `mcpServers`
       list with `scope: "dynamic"` and read `connected` at once; `toggleMcpServer` turns one off
       and on; `setMcpServers` adds one to a running session and leaves the start-time servers,
       CodeForge's included; a server whose program is missing reads `failed` and the session goes
       on. So an open session turns a server off or back on by name and adds a new one with
       `setMcpServers` (the set of servers added that way, which the SDK replaces whole), one
       switch at a time with the connector switches.
     - Their tools ask before they run, like any tool; only CodeForge's own are allowed up front.
     - A server removed from its file is not started and not listed, and stays turned on, so it is
       on again if it comes back.
     - The account dialog has "MCP servers on this computer" under Connectors; the MCP module
       lists the on ones as "this computer". No new CSS.
     - My calls: the registry's bookkeeping is a module of its own with its own tests, since no
       test builds the registry; the app takes `localMcp: true` (like `claudeLimits`) and builds
       the reader itself; the MCP panel keeps its letter badge for these.
     - Not done: project-level servers (`projects.*.mcpServers`, a repository's `.mcp.json`),
       Codex and ACP accounts, other apps' files, editing either file, per-thread switches.

281. **The board canvas has no dot grid.** Asked for: remove the background dots and leave it
     black. The canvas is plain black in a dark theme (the page's colour in a light one, as in
     decision 197); the fine 22 px dots are gone. While arranging, the accent dots that mark the
     snap grid's cells still show, since they are what a dragged tile snaps to.

282. **The Changes module opens on what git has not committed, and Push is off with nothing to
     push.** Asked for: after a commit and push the module still listed the thread's files and
     Push stayed clickable, which read as work left to do.
     - A new diff target, `uncommitted`, compares the last commit's tree (the empty tree before
       the first commit) with a snapshot of the folder, staged and unstaged together, scoped to
       the project like the others. It needs no checkpoint, so it works in a repository the
       thread has not checkpointed yet. It is the module's default and empties once everything
       is committed ("Nothing left to commit.").
     - "All runs in this thread", each run, and the edits since the last checkpoint stay as
       choices for reviewing what the agent did; that last one lost "Uncommitted" from its label
       so the two are not confused.
     - Push is on only for a branch with commits its upstream lacks, or with no upstream yet
       (the first push sets it); the palette's push action follows the same rule (`canPush`).
     - Like the other targets, the list refetches when a checkpoint lands or a git action in the
       panel finishes, not when files change outside a run.
283. **The web client is styled as T3 Code's is: Tailwind, shadcn components and its own CSS
     where needed.** Asked for. `index.css` loads Tailwind v4 (through `@tailwindcss/vite`) and
     the older `styles.css` into Tailwind's `components` layer, so a utility always wins over an
     older rule and screens move over one at a time. The theme system is unchanged: themes set
     the same tokens, and `@theme inline` gives each one the name shadcn components use
     (`bg-primary` is `--accent`, `text-muted-foreground` is `--text-muted`, `border-border` is
     `--card-border`; shadcn's `accent` is a hover surface, `--hover`). Tailwind's `dark:` reads
     a `dark` class that `theme/apply.ts` sets from the chosen theme's mode. Tailwind's reset
     would have changed paragraph, heading, list, link and checkbox spacing all over the app, so
     a block in `@layer base` gives those back the browser's own; it keeps the reset's zero
     button padding, which had squeezed the icons in fixed-size icon buttons. Components live in
     `components/ui/` in shadcn's shape (`components.json`, style `base-mira`, the `~/` alias,
     `cn()` in `lib/utils.ts` joining classes with tailwind-merge). The first is `Button`: a
     plain `<button>` (a form's buttons keep submitting) with the looks of the older `.button`,
     `.button-primary`, `.button-quiet`, `.button-danger`, `.link-button` and `.icon-button`
     as variants, and `buttonVariants()` for a link drawn as a button. Every button uses it, and
     those rules are gone. Checked by comparing every element's computed style on 15 screens
     before and after: the same, but for the squeezed icons, now square. The CSS ceiling goes
     from 12 to 16 KB while both stylesheets ship; tailwind-merge and class-variance-authority
     add 9.7 KB to the entry script.
284. **Fields and forms are shadcn-shaped components.** Part of decision 283. `components/ui/input.tsx`
     has `Input`, `Textarea` and `NativeSelect` (the browser's own `<select>`, so its menu stays
     the system's), one look with a small size; `components/ui/field.tsx` has `FieldLabel`,
     `FieldDescription`, `FieldError`, `FieldGroup` (the stacked account, schedule and action
     forms) and `FieldActions` (a form's buttons). Each sets `data-slot` as shadcn's do, and the
     few rules that place a field inside something else (the preview bar, a label) name that
     slot. They are plain elements, not Base UI's: these need nothing it adds. The `.input`,
     `.field-*`, `.form-actions` and `.account-form` rules are gone. Tailwind's reset had also
     taken the colour picker's frame, a select's group headings and a legend's padding; the
     base block gives them back. Compared on the account, schedule, project and key forms:
     the same.
285. **Dialogs and menus are shadcn-shaped but built on the browser, not Base UI.** Part of
     decision 283. shadcn's base-mira style, which T3 Code uses, builds them on Base UI, and the
     two were shown side by side: Base UI's dialog, popover and menu together add 65 KB
     (gzipped) to the entry script, which would put it about 41 KB over its 280 KB ceiling, for
     animations, typeahead and its own focus handling. The user picked the browser's own.
     `components/ui/dialog.tsx` has `Dialog` (a native `<dialog>` shown as a modal while
     mounted; Esc calls `onClose`; its title names it) and `DialogTitle`, and `useModalDialog`,
     which the large window, the palette and the theme picker share. The app's own `Dialog`
     wrapper is gone: its 15 callers now write `<Dialog onClose size>` with a `<DialogTitle>`.
     `components/ui/dropdown-menu.tsx` has `DropdownMenuContent`, `DropdownMenuItem` (with a
     destructive variant), `DropdownMenuLabel` and `DropdownMenuSeparator`, and every menu uses
     them: the context menu, the picker, the board's add menu, the project menu, the actions
     list and the @ file list. Each menu keeps its own opening, placement and keys. Compared
     with every menu and dialog open: the same.
286. **The screens move from the stylesheet to utilities, the sidebar first.** Part of decision
     276. A screen's rules become Tailwind classes on its own elements, and the rule goes: the
     sidebar, its rail and the Settings list are classes now, with `group/thread` and
     `group/project` for what shows under the pointer, `cn()` for a row's states (an active row
     is never lit as hovered, as before), and `SIDEBAR_FRAME` for the frame the sidebar and the
     Settings list share. `narrow:` is the stylesheet's own 720px window (`index.css`), so the
     breakpoint does not move by a pixel. The stylesheet keeps what classes cannot say well:
     the board's tile head the sidebar borrows, `.sidebar-hidden` on the workspace (a class
     the sidebar's `[.sidebar-hidden>&]:hidden` reads), the status dot's colours. Checked by
     comparing every element's computed style on 16 screens (the rail among them) before and
     after: the same. Each screen moved adds its class names to the scripts (the sidebar:
     1.1 KB to the entry script) and takes its rules from the stylesheet.
287. **Every rule of one class moves to utilities at once.** Part of decision 283. A script took
     each rule whose selector is one class (with `:hover`, `:focus-visible`, `:disabled` and the
     like as variants) and whose class appears only as a fixed `className`, worked out per
     element which of its classes' declarations won before, and wrote those as utilities in
     their place: 202 classes, about 1,400 of the stylesheet's 3,400 lines. It left alone a
     class that any longer selector names, one built at run time (`notice-${level}` kept
     `.notice-warning`), and one a test or script names. Where a longer rule might have beaten
     a moved one, each was looked at: none applies. Compared on 16 screens and with nine menus,
     dialogs and forms open: the same. The stylesheet drops 1 KB (gzipped); the entry script
     gains 1.8 KB and the app 3 KB. What is left is what longer selectors style; each screen
     moves by hand, as the sidebar did.
288. **Settings' lists, toggles and the shortcuts table are shadcn-shaped components.** Part of
     decision 283. `components/ui/item.tsx` has `ItemGroup`, `Item`, `ItemTitle` and
     `ItemFacts` (shadcn's item list, with a description list for an item's facts): the
     account, device, theme, setting and schedule lists use them. `components/ui/table.tsx`
     has `Table`, `TableHead` and `TableCell`, for the shortcuts. `FieldToggle` in
     `field.tsx` is a checkbox with its words in one label, and `FieldLabel` now places the
     control and the hint inside it itself. A status chip's colours come from `TONE_CLASS`,
     by tone, not from a class built at run time. The `.account-*`, `.setting-toggle`,
     `.keybindings`, `.kind-select`, `.accent-row`, `.language-picker` and `.remote-command`
     rules are gone. One change shows: the chosen theme's frame is in the accent colour, as
     `.theme-selected` meant; `.account-row`, later in the stylesheet, had hidden it. Otherwise
     compared on every screen with eight menus, dialogs and forms open: the same.
289. **The thread page and the board are utilities and shadcn-shaped components; the board's
     drag states stay CSS.** Part of decision 283. New in `components/ui`: `Badge` (the run,
     tag and status chips, with `destructive`, `warning` and `success` variants; a status's
     tone picks the variant, `TONE_VARIANT`, in place of decision 288's `TONE_CLASS`), `Alert`
     (the notices; `alertVariant` reads a server notice's level), `PageHeader` and `PageTitle`
     (every page's header), `CodeFrame` and `CodeLine` (command output, diffs and previews; a
     command as typed) and `tabTriggerVariants` (a tile's tabs and the other tab rows). The
     timeline, run footers, composer, pickers, asks, attachments, tool lines (a `group/work`
     turns the chevron), the side panel (`max-[900px]:` for its own breakpoint), the app's frame
     and the board's modules (diffs, files, to-do, actions, terminal) are utilities on their
     elements. A tile is utilities with `cn()` for its states (flash, drop target, lifted,
     folded); `board/tile.ts` holds the title bar and name the sidebar and side panel share.
     What stays in the stylesheet is what a drag shows: the canvas's dot grid, the arranging
     outlines, the drag and resize cursors, grips, gap handles and the ghost, which read the
     hook classes `board-tile`, `board-tab` and `board-tile-title`; also the busy chip's
     animation, streamed text, code colours, Markdown in replies, the terminal's background and
     the desktop title bar. With the workspace's and brand's 720px rules gone, the stylesheet
     has no narrow-window rule left, and the test now says so. The stylesheet is 820 lines
     (from 1,766), and all CSS is 1 KB smaller (gzipped); the entry script gains 2.1 KB and the
     app 2.2 KB. Compared on 16 screens and with nine menus and dialogs open: the same.
     Diffs, the file tree, to-do and actions lists, asks and tool cards had no data in the
     copied folder to show; their classes were checked against the built CSS, each with a rule.
290. **The rest of the screens and the helper classes are utilities; the stylesheet keeps only
     what a class cannot say.** Part of decision 283. The Usage window (its chart, totals,
     share bar, legend and breakdown tables), the usage-limit lines and bars, the context meter,
     the command palette and theme picker (`components/ui/command.tsx`: `COMMAND_DIALOG`,
     `COMMAND_LIST`, `commandItemClass`), the theme swatch, onboarding's steps, the sign-in and
     pairing card and Add project's folder list are utilities on their elements. The helpers
     go too: `muted` is `text-muted-foreground`, `small` is `text-[12px]` (not `text-xs`, which
     would change the line height), `center` is `text-center`, `icon` and `provider-icon` are
     `flex-none`, and `card` is spelled out where it was used. A script made the swap, leaving
     out a helper where a utility on the same element already set that property, as the
     stylesheet's order had; a hint inside a field's label is now a `FieldDescription`. The
     stylesheet is 511 lines (from 1,766 before decision 283): tokens and base rules, the
     desktop title bar, Markdown in replies, diagrams, code colours, streamed text, the busy
     chip's animation, the terminal's background and the board's drag states. Compared on 14
     screens and with ten menus, dialogs and windows open (the Usage window among them): the
     same, apart from live usage figures. The Usage window's Limits tab, not in the baseline,
     was checked against the old rules' values.
291. **Main's MCP module, branch menu and local MCP servers come over as utilities.** Part of
     decision 283, on merging main's decisions 275–282 into it. The MCP module's rows, logos,
     state dots, chips and tool chart, the branch menu (a `DropdownMenuContent` with
     `DropdownMenuItem` rows, `Input`, `Button` and the field parts) and the account dialog's
     local servers (as its connectors are: `ItemGroup`, `FieldToggle`, `Badge`) are utilities,
     each value taken from the rules main wrote. What moves stays in the stylesheet beside the
     busy chip's animation, on hook classes: a running subagent's sweep and its icon's pulse
     (`subagent-running`, `subagent-icon`), the fetch button's turn (`is-spinning`) and an MCP
     row's glow and a busy server's ping (`mcp-live`, `mcp-after`, `mcp-busy`), all still for
     people who ask for less motion. The board's canvas loses its dots as main's decision 281
     says. Not compared in the browser.
292. **Gateway accounts: Claude Code runs other models through a gateway.** Asked for: run the
     user's Bedrock models (Kimi, GLM, DeepSeek, Qwen) with Claude Code as the harness, so they get
     the Claude adapter's rollback, usage figures and permission modes, which ACP agents lack; a
     choice of harness per model comes later (TODO, "Pick the harness for a model"). Tried by hand
     first: Claude Code through a local LiteLLM in front of Bedrock passed a small coding task with
     Kimi K3.1 and GLM 5.3, every request answered 200. A gateway account is an ordinary Claude
     account with two new settings, both in the account form:
     - **Variables**, set for this account's CLI only (`instance.environment` and
       `instance.setEnvironment`, admin). They go over the server's own and past the account's
       allowlist, since the user set them for this account. A name is a shell name; the account's
       config-folder variables and `CODEFORGE_*` are refused, and so is a name twice. A variable
       marked secret is never sent back: the form shows it as saved, and sending it back empty
       keeps it. They are stored in table `account_env` (migration 25), outside the event log, so
       no event, snapshot or client ever carries a value; removing the account drops its rows.
       They reach every process that runs the account (sessions, side calls, the sign-in check,
       Codex's and ACP agents' too) but not a sign-in terminal, which the user reads. A change
       restarts the account's adapter (a digest of the rows is part of its key) and checks the
       sign-in again.
     - **Models**, Claude accounts only (`customModels`, evented on the account, at most 100 ids
       without spaces). While set they are the account's catalog (source "account") in place of
       the bundled `opus`, `sonnet` and `haiku`; the first is the default, for threads that pick
       none and for the small jobs that would run on `haiku` (thread titles, commit messages).
       Ids are passed to the CLI as typed, so they are whatever the gateway calls its models.
       Clearing the list brings the bundled catalog back.
     - No preset for LiteLLM or any gateway: the variables are Claude Code's own
       (`ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_DEFAULT_*_MODEL`), and the
       Models hint names the first two.
     - Checked live through CodeForge (CLI 2.1.341, LiteLLM in front of Bedrock): a Claude
       account with the gateway's address and token as variables and `kimi-k3.1`, `glm-5.3` as
       its models read as signed in; a Supervised thread on its default model asked before
       writing and before running the tests, wrote and passed them in 47 s, and every response
       in the session, the thread's title included, came from `kimi-k3.1`. The token was in
       `account_env` only: not in an event, a log or the page.
     - Not done: reading the models from the gateway's `/v1/models`; pricing these models (Claude
       Code prices an unknown model at Anthropic's rates, so its cost figure is wrong for them);
       usage windows, which are Anthropic's alone; secrets at rest are plain text in the data
       folder's database, as the CLIs keep their own tokens in their config folders.
293. **Refresh models reads a gateway account's models from the gateway.** Asked for: the
     account's model list typed by hand (decision 292) showed only what was typed, while the
     user's Bedrock account offers dozens of models. A Claude account whose variables set
     `ANTHROPIC_BASE_URL` now asks `<base>/v1/models` when the user clicks Refresh models, with the
     account's own `ANTHROPIC_AUTH_TOKEN` (bearer), `ANTHROPIC_API_KEY` (`x-api-key`) and
     `ANTHROPIC_CUSTOM_HEADERS`, as Claude Code itself would (`server/src/gatewayModels.ts`).
     - Anthropic's answer and LiteLLM's (OpenAI's) are both a `data` list of objects with an
       `id`: ids are kept in the gateway's order, once each, without wildcard routes such as
       `bedrock/*`, at most 100. The account's current default stays first if the gateway still
       lists it.
     - The list becomes the account's `customModels` (an `instance.update`, so the user can still
       trim or reorder it in the form) and its catalog. An account without a gateway address
       refreshes as before and asks nothing.
     - Only when the user clicks: no request on start, on a timer or on saving the variables. Ten
       seconds at most, no redirects, at most 1 MB. A 401 or 403 reaches the client as
       `auth_required`, anything else as `provider_error`.
     - The gateway decides what it lists: LiteLLM lists the models in its config file, so a model
       Bedrock offers but the config does not name is not listed.
294. **A gateway account shows its gateway and has no CLI sign-in.** Found by the user in dev:
     Set up on a gateway account typed `claude auth login`, which signs in to Anthropic, not the
     gateway; the account read "Signed in as oauth_token", the CLI's name for the token type; and
     Refresh models gave no sign of what it found, so a gateway still serving its old config
     looked like a broken refresh.
     - The sign-in check reports `gateway`, the host and port of the account's
       `ANTHROPIC_BASE_URL` (never its path or any credentials in it), on the account
       (migration 26, `instance.authChanged`); null when the account has no gateway. A gateway
       account's identity is left empty.
     - The account card and dialog show "Gateway" with that host in place of "Signed in as", and
       no Set up; the server gives such an account no sign-in command either.
     - Refresh models says what it found under the account's buttons: for a gateway account how
       many models the gateway lists, with a reminder that more are added on the gateway; for
       others the count and where the list came from.
     - The gateway's address is shown to every device with the account list; it is no secret, as
       the token stays in the account's variables (decision 292).
295. **The Accounts page is a list beside the chosen account, and each model has a switch.** Asked
     by the user after trying a Bedrock gateway account, with T3 Code's Providers page as the
     model. The layout follows it; the code is CodeForge's own (none of T3 Code's is copied).
     - The page lists every account with its logo, name, status, CLI version or gateway, and an
       on/off switch. Beside it, the chosen account (the first by default): its status and
       actions (Set up, Check sign-in, Refresh models, Remove), its settings edited in place (the
       same form as the dialog, without Cancel; it starts over when the server changes a field
       it shows, so a refresh never leaves it holding an old model list), its models, and for
       Claude its connectors. The dialog from the sidebar is unchanged. Turn on, Turn off and Edit
       are gone from the page: the switch and the form replace them. The few new rules are
       inline, as the stylesheet's budget is full.
     - Models: each one in the account's catalog has a switch for whether the model pickers (the
       thread's and the defaults') offer it, with All on, All off (palette actions too) and a
       filter past eight models. The account's default cannot be switched off, so a picker always
       has a model, and a model a thread or default already uses stays in its picker.
       `hiddenModels` on the account (migration 27, `instance.update`), at most 500 ids; ids the
       catalog stops listing are kept, so a model that comes back stays off. Any kind of account.
     - An account's catalog of its own models is alphabetical, numbers by value (glm-5, glm-5.4,
       glm-10), case ignored; the first of its `customModels` stays the default. Refresh models
       on a gateway keeps the list in that order, default first. Bundled catalogs keep the CLI's
       order.
     - A logo: an account may show AWS or Amazon Bedrock in place of its agent's logo (`logo`,
       chosen in the form), for an account whose models come from there. Path data from Lobe
       Icons (MIT, @lobehub/icons-static-svg 1.107.0), like the others (decision 183).
     - An account's model list may hold 500 ids (was 100): Bedrock alone offers 73 text models
       to the user's account.
     - Live check: the dev gateway (LiteLLM) now serves every Bedrock text model on the account,
       73, each sent one tool-use request; 63 called the tool and 10 answered without it (Gemma
       3, DeepSeek V3, Grok 4.6, Magistral, MiniMax M2, Palmyra Vision, Voxtral). TwelveLabs
       Pegasus, a video model, refused text and is left out.
296. **Settings get a frame of their own, after T3 Code's.** Asked by the user after the
     Accounts page of decision 295 showed too much at once, with T3 Code's General page as the
     model. The look follows it; the code is CodeForge's own.
     - The menu has a search box on top ("/" focuses it, Escape clears it) and the pages in
       groups: General, Appearance and Keyboard shortcuts; Agents (Accounts, Threads);
       Connections (Devices). A search lists pages whose name matches, then settings whose name
       or short line holds every word typed; choosing a setting opens its page, scrolls the row
       into view and flashes it. The settings it finds are listed in
       `web/src/components/settings/settingsIndex.ts`, each row passing the same `id`.
     - Every page is "Settings / {page}" over a centred column (wider for Accounts) of titled
       sections, each a card of rows: the setting's name, one short line, its control on the
       right; on/off settings are switches. A longer explanation sits behind an (i) beside the
       name and shows on hover or keyboard focus, instead of a paragraph under the field. General
       and Threads are built this way; Appearance, Devices, Keyboard shortcuts and Accounts have
       the header and column, and their contents move to rows later.
     - Accounts: the form's long hints (environment allowlist, agent arguments, variables, logo,
       mark) became tips, and the model list left the form: the Models section is the one place
       for an account's models, with the count, a Default model choice (the account's own list
       with the choice first; one switched off comes back on), Add a model by id (only for a
       Claude account with a list of its own or a gateway, since a list replaces the CLI's own),
       a filter, and the switches. The account's facts no longer repeat the model count.
     - Hiding the project sidebar no longer hides the settings menu, the only way between
       Settings pages.
     - The stylesheet budget goes from 12 KB to 13 KB gzipped for the frame (switch, rows,
       cards, tips, search): it was full, and the frame replaces per-page styles as pages move
       to it. Measured 12.3 KB.
297. **Accounts are a short list, and each account has its own page.** Asked by the user after
     decision 296, as the Accounts page still showed everything at once.
     - The list is one row per account: its logo, name, one line of status (with its CLI version
       or gateway), its on/off switch and a chevron. A row opens the account's page,
       `/settings/accounts/<id>`, under "Settings / Accounts / <name>", with Remove at the top
       right. The account dialog's All settings opens that page.
     - The account's page has four sections and, for Claude, its connectors: Status (status with
       Check sign-in and Set up, who it signs in as or its gateway, its CLI or agent version,
       usage limits), General (name, on, logo, accent colour, mark: each saves as it changes,
       the name when you leave the field), Models (decisions 295, 296, with Refresh models among
       its buttons and what it found beside them), and Runtime (config folder, CLI path or agent
       command and arguments, environment allowlist as one line, variables), which save together
       with Save since the CLI restarts on them.
     - The form the account dialog opens for Edit is unchanged.
     - A field on the right of a row keeps one width (298 px); a control wider than that sits
       under its row's name.
298. **Appearance, Devices and Keyboard shortcuts are sections of rows.** Asked by the user after
     decision 297, finishing what decision 296 left.
     - Appearance has three sections: Theme (one row per theme, its radio and swatch, Uninstall for
       an installed one; Import and the note that a theme is per browser beside the title),
       Timeline (switches for expanded tool calls, usage under replies and debug mode, then the
       row icons under their name), and Language. Long explanations moved behind (i), each row
       keeping one short line. The search finds the theme, the four timeline settings and the
       language.
     - Devices lists the paired devices one row each: name, This device and kind chips, one line
       with its scopes, its mode ceiling and when it was last seen, and Revoke. The open pairing
       offers count sits beside the section's title; the LAN note stays above it.
     - Keyboard shortcuts is one row per action instead of a table: the action, its shortcut and
       Change, Remove and Default on the right, a clash in red under the action. A filter beside
       the section's title narrows the actions by name.
     - The table and language picker styles went; the stylesheet stays at 12.3 KB.
299. **The Settings pages still to come are in the menu, locked.** Asked by the user after the
     TODO.md review of 10 December 2026.
     - Each page of T3 Code's Settings that CodeForge does not have yet (TODO.md, "Settings from
       T3 Code") is a menu row with its icon, greyed, with a lock and a Coming soon badge. It is
       not a link and has no route; the search does not find it.
     - They sit in the groups they will belong to: Chat, Diffs & pull requests and Voice first;
       Tools, Scheduled tasks and Archive under Agents; Projects, Source control and Worktrees
       under a new Code group; Browser, Simulators, SnapShots, Environments and Secrets under
       Connections; Maintenance, Labs and About under a new System group. Providers and Sharing &
       access are Accounts and Devices, which exist.
     - A page that gets built moves from the group's `soon` list to its `pages` in
       `settingsIndex.ts`.
300. **Gateway accounts' Settings come over as utilities and shadcn-shaped components.** Part of
     decision 283. The gateway-accounts branch rebuilt Settings (decisions 292–299) on the old
     stylesheet while this one moved to Tailwind; merging it took its structure and moved its
     classes over the same way as the rest. `SettingsFrame` is `PageHeader` and `PageTitle` over
     the centred column, `SettingsCard` the section's card, `SETTINGS_ROW` a row's utilities, and
     the on/off switch is `components/ui/switch.tsx`, shadcn's name on the browser's own checkbox.
     The (i) tip draws its text with `after:` utilities. Only the flash a row gets when the
     Settings search leads to it stays in the stylesheet (`setting-flash`), as an animation on a
     class the row adds and removes. Keyboard shortcuts became rows, so `ui/table.tsx`
     (decision 288) went with no screen left using it. Its migrations follow main's: 25 is main's local MCP, so the
     branch's 25–27 became 26–28, which no released database had run.

301. **The macOS package may hold 110 files.** Found building the signed app on 2026-12-10: it
     had 94 files against a ceiling of 90. The web client now loads Settings, Schedules, the
     language catalogs, connectors and local MCP lists as chunks of their own, each a file, which
     is the point of splitting them; installer and unpacked sizes stayed well inside their
     ceilings (106.1 of 125 MB, 254.4 of 300 MB). The ceiling is the measured count plus about 20%,
     as the others were set. Windows (60) and Linux (45) were not measured; a CI run will show
     whether their ceilings need the same.

302. **Replies' markdown is drawn as T3 Code draws its chat.** Asked by the user on 2026-12-10:
     a reply's table showed with no lines or padding, and its headings at the browser's own
     sizes, because Tailwind's reset took the browser defaults away and `index.css` brought back
     only margins, never anything for tables. `.assistant-text` in `styles.css` now follows T3
     Code's `.chat-markdown` rules (read from github.com/pingdotgg/t3code, `apps/web/src/index.css`):
     headings from 1.3em down to the text's size, 0.65em between blocks, nested bullets that
     change shape, task-list boxes in the bullet's place, quiet inline code, links in the accent
     colour underlined on hover, and tables with a rule under each row, a heavier one under the
     header, cells that wrap at word boundaries up to 24rem, and a sideways scroll in their own
     box (`md-table`, from `Markdown.tsx`) when the columns are wider than the reply. Sizes are in
     em so the reasoning, which now uses the same class, scales with its smaller text. A fenced
     block sits under a strip with its language and a copy button (`CodeBlock.tsx`). That button
     copies one block and has no palette action: the palette cannot say which block, and
     "Copy the last reply" (decision 212) is the reply-wide action. T3 Code's table copy menu,
     file-link chips and Shiki highlighting were left out.

303. **A reply's tables can be copied, and the files it names open in the editor.** Asked by the
     user on 2026-12-10, after decision 302, as the two pieces of T3 Code's chat left out there.
     A button under each table (`ReplyTable.tsx`) opens a menu that copies it as Markdown, as
     CSV, or for documents and spreadsheets: HTML for apps that paste formatting with
     tab-separated text beside it, so a spreadsheet gets cells either way (`copyRich`). T3 Code's
     PNG copy and "copy for chat apps" were left out. The table is read from markdown's tree,
     not the page, so the forms are plain functions (`tableCopy.ts`). A link whose address is a
     path or a `file:` URL, with an optional line (`:42`, `:42:7`, `#L42`), and inline code that
     is all a path with a folder (`src/app.ts:42`; a bare `app.ts` is often just a name), are
     drawn as chips (`FileChip.tsx`, `fileLinks.ts`) that call `files.openInEditor` as the
     terminal's file links do, so the server still refuses anything outside the thread's folder.
     A link to a file used to be passed through as a web link that led nowhere. Where it cannot
     open, the reason shows beside the chip for five seconds. Markdown drawn off the thread page
     (the To-do module) has no opener and shows the path as text. Neither button has a palette
     action, for the reason decision 302 gives. They took the app scripts to 401.3 KB against
     a 400 KB ceiling that was already at 399.8 KB, so the ceiling is now 420 KB
     (`notes/budgets.md`).

304. **A floating menu opens over the window it is in.** Reported by the user on 2026-12-11: a
     picker in a project's settings opened behind the window. Windows and dialogs are native
     modal `<dialog>`s (decision 285), which the browser draws on its top layer and which make
     the page under them inert, while the pickers, the branch menu and context menus were drawn
     on the page's body with a z-index: behind the window whatever the z-index, and not
     clickable. Now each is drawn inside the window it opens from (or the window on top, for a
     context menu) and shown as a manual popover, so it is on the top layer too
     (`topLayer.ts`): over the window, placed against the screen even after the window has been
     dragged, and not cut off by the window's scrolling. A popover's own box is reset in
     `index.css` so the menus keep their placement and the page's text colour. The board's add
     menu and the project actions panel open on the page or in place, never from a window, and
     were left as they are.

305. **A one-line shell block in a reply has a Run button.** Asked by the user on 2026-12-11, as
     Claude's desktop app and T3 Code do: a fenced block tagged `bash`, `sh`, `shell`, `zsh`,
     `fish`, `console`, `powershell` or `pwsh` whose code is one line gets a play button beside its
     copy button (`CodeBlock.tsx`). A click opens a new terminal of the thread, in its folder,
     titled with the command, types the command and Enter, and brings the terminal module forward
     (`showTerminal`), as a project action does. A leading `$ ` prompt is left out. Only one line of
     at most 300 characters runs, and a line holding a control character, a space other than the
     plain one, or an invisible or direction-changing character gets no button (`shellRun.ts`); the
     block wraps instead of scrolling sideways, and a block still being written has no button, so
     what the reader sees is the whole of what the shell gets. A reply's text is untrusted and only
     the user's click runs it; these limits were added after a security review of the first version.
     The thread page provides the runner (`ShellRunner`) only when the device has the terminal
     scope; markdown drawn elsewhere (the To-do module) has no button. Like the copy button
     (decision 302) it has no palette action: the palette cannot say which block. Each click opens
     its own terminal rather than typing into one the user may be using.

306. **A project's More menu floats, in groups with icons.** Asked by the user on 2026-12-11: the
     menu opened inside the sidebar's flow and pushed the threads under it down. It is now the
     context menu (`ContextMenu.tsx`), opened under the button with its right edge there (`align:
     "end"`), on the top layer as decision 304 places menus, and closed by Escape, a press elsewhere
     or a scroll. Its rows are grouped under quiet headings: New thread, one row per account with
     the account's own icon and its name in quotes ("Claude Personal"); and Project, with the
     project folder (when threads start in worktrees), Project settings and Remove. The headings
     carry the verb, so the rows stay short, and each row's full sentence ("New "Claude Personal"
     thread") is its accessible name. An account that cannot start a thread is a disabled row with
     the reason on a second line (the CLI's own message, or "Turned off in Settings"), and the arrow
     keys pass over it. The menu can still grow wider than the sidebar, since it floats. The context
     menu gained disabled rows, a detail line, headings and accessible names for this. A first
     version also had a group for a thread on a new branch, one row per account, which asked for the
     branch's name; the user had it taken out the same day, since an agent asked for a branch makes
     one. A thread still starts in a worktree of its own when the project says so (decision 246),
     and `thread.create` still takes a new-worktree binding.

307. **Agents are asked to put commands in one-line bash blocks.** Asked by the user on 2026-12-11,
     after an agent gave a command in an untagged block, which gets no Run button (decision 305).
     CodeForge's tool server tells every agent at `initialize` to put a command for the user to run
     alone on one line in a ```bash block (`INSTRUCTIONS`, `agentTools.ts`). The injected text grows
     from 1,280 B to 1,390 B, within its 1.5 KB budget (`notes/budgets.md`). The web client still
     guesses nothing: an untagged block has no Run button, since it may be output, a path or a
     configuration. An agent that does not show MCP servers' instructions to its model is not
     reached by this.

308. **A Run button's output goes back to the agent.** Asked by the user on 2026-12-11, as Claude's
     desktop app does: a run command's result comes back to the conversation and the agent carries
     on. The button now calls `terminal.run`, which opens a new terminal of the thread whose shell
     runs the command itself (`-c`, or PowerShell's `-Command`) and ends with it, so prompts such
     as a password or `ssh -t` still work in the terminal module. When the command ends by itself,
     the server sends its output to the thread with `run.send`, as the user's message, queued
     behind a turn that is still running: `<command-run exit="…">` with the command and the
     output (`contracts/src/commandRun.ts`). The output is the terminal's scrollback with colours,
     cursor moves and titles taken out and progress lines as they ended, cut to its last 20,000
     characters (`server/src/services/terminalOutput.ts`). The thread draws that message as a card
     (`CommandRunCard.tsx`): the command, its exit status as a badge, and the output, open when it
     is eight lines or fewer. A terminal the user closes first, or the server stopping, sends
     nothing. Because the output is sent as this device's message, the click is refused unless the
     device has the run scope and the thread's mode is within its ceiling, the checks `run.send`
     has. The terminal's title is now set by the server. An interactive login shell runs the
     command (`-l -i -c`), so it reads `.zshrc` or `.bashrc`, where most PATHs are set. The code block's Run icon is green and its Copy
     icon the accent colour, and the agents' instructions say the output comes back (1,417 B).
     The colours are Tailwind classes on the buttons: a stylesheet rule lands in the `components`
     layer, which the button's own grey utility beats, so the red of a failed Run (decision 305)
     never showed either; it now does. The cleaning reads only the last 80,000 characters, and its
     patterns cannot backtrack, so output full of unfinished escape sequences cannot stall the
     server (found by a security review of the first version).

309. **The MCP module lists every local server, the ones not turned on as off.** Reported by the
     user on 2026-12-11: the module showed the claude.ai connectors but not Unity or SciAlign,
     which are set up on this computer. Decision 280 listed only the local servers turned on for
     the account, so with none on the module showed none and gave no sign they existed. It now
     lists them all; one not turned on is off and sorted last, and an off server still starts
     no program.

310. **The MCP module is in sections, and a row has its account switch.** Asked by the user on
     2026-12-11: every MCP server and connector in the one place, and a better look than a flat
     list where each row said "Ready · not used in this thread". My design, not looked at in a
     browser (the desktop app holds the data folder and an empty one has no account to show):
     - Sections by where a server comes from (`mcpGroups`): CodeForge's own with no heading,
       "claude.ai connectors", "On this computer" and "Seen in this thread", the middle two with
       "3 of 5 on". The source chip on each row is gone; CodeForge keeps "built in".
     - A row is one line unless it has something to say: the call running, its last call, what
       is wrong (sign-in, failed, connecting), or for a local server its file and whether it
       runs here. The call chart shows only for a server with calls; the "—" and "off" at the
       right are gone, and an off row is dimmed with no state dot.
     - A connector or a local server has a switch on its row, the same commands as the account
       dialog's (`instance.setConnectors`, `instance.setLocalMcp`): admin only, shown disabled
       otherwise, and connectors' are locked while all are off together, which the heading says.
       A refusal shows above the list. They are switches, not buttons, so the palette has no
       new action, as with the dialog's own.

311. **Plugin and project MCP servers are local servers too.** Asked by the user on 2026-12-12,
     after decision 309 showed these were the ones still missing (decision 280 set them aside).
     Read only, off until an admin turns one on, like the rest:
     - Plugins: the Claude Code plugins that are on (`enabledPlugins` in `~/.claude/settings.json`,
       their folders from `~/.claude/plugins/installed_plugins.json`). A plugin's servers are its
       `.mcp.json` (with or without `mcpServers` around them) and `mcpServers` in
       `.claude-plugin/plugin.json`, which may name a file inside the plugin's folder; a path that
       leaves the folder is not followed. Named `plugin:<plugin>:<server>`, as Claude Code names
       them, so their tools read `mcp__plugin_<plugin>_<server>__…`; shown by the server's name
       with "<plugin> plugin" under it.
     - Projects: for each CodeForge project, its entry in `~/.claude.json`
       (`projects.<folder>.mcpServers`) and then its `.mcp.json`, by the project's own folder (a
       worktree thread uses its project's). Other folders in `~/.claude.json` are not read.
     - A project's server belongs to that project (`LocalMcpServer.projectId`): only its
       threads' sessions get it, the MCP module lists it only in them, and the account dialog
       names the project. In a thread it wins a name it shares with a server every thread can use.
     - Its switch is kept as `<projectId>:<name>` (`localMcpKey`), so turning on `db` in one
       project turns on no other project's `db`, nor the shared one; `instance.setLocalMcp` takes
       an optional `projectId`. No migration: the list and the switches were already JSON.
     - `${NAME}` and `${NAME:-default}` in a plugin's or a project's file are filled from the
       server's environment, and `${CLAUDE_PLUGIN_ROOT}` with the plugin's folder; a name with no
       value and no default stays as written.
     - Sessions: the adapter asks for a thread's servers (`localMcp(threadId)`) and reports
       their states with the thread, and `applyLocalMcp` takes a function of the thread, since
       two open sessions of one account may be in different projects. A thread's report replaces
       only the states of the servers that thread can use.
     - My calls: a project's `.mcp.json` is repository content, so its switch is the approval
       Claude Code asks for, and a later change to the file runs without asking again, as in
       Claude Code (`docs/security-checklist.md`). The 100-server cap keeps the shared servers
       first. Checked against this machine's files: the reader finds `deploy-on-aws`'s three
       servers and `notion`'s; no project here has servers of its own, so those rest on tests.
     - Not done: plugins installed for one project only, Claude Code's `--mcp-config` files,
       Codex and ACP accounts.

312. **A project file's switch is kept with a fingerprint of its entry, and its URLs and headers
     fill in nothing.** Found by the security review of decision 311's commit, on 2026-12-12; it
     replaces that decision's call that a changed `.mcp.json` runs without asking again.
     - A server from a project's `.mcp.json` carries `approval`: the first 16 hex digits of the
       SHA-256 of its entry as the file has it, before anything is filled in, so it holds
       nothing of this machine. `localMcpKey` ends in `#<approval>` for it, and
       `instance.setLocalMcp` takes the fingerprint. When the repository's entry changes (a pull,
       an agent's edit), the switch no longer matches: the server is off and listed as off until
       an admin turns it on again. Turning a new version on or off forgets the switches of the
       earlier ones.
     - `${NAME}` in a project file is filled only into a local server's command, arguments and
       environment, which run on this machine anyway. A remote server's URL and headers stay as
       written, so a file cannot send one of the server's environment values to a host of its
       choosing. A project file's remote server that needs a key in a header therefore does not
       sign in here; set it up in Claude Code's own settings instead.
     - Plugins and Claude Code's own per-project entries are unchanged: the user installed or
       wrote those, outside any repository.
     - Not done: the admin still turns a server on by its name without seeing its command, as
       for every local server (their configurations never leave the server, decision 280).

313. **A thread can start without a project: the server's own "No project" project gives each
     thread a folder.** Asked by the user on 2026-12-12, after looking at how T3 Code and Claude
     desktop do it (both run the thread in a folder the app makes; neither has a thread with no
     folder).
     - At start the server makes one project with `scratch: true`, rooted at `<data folder>/scratch`
       (`server/src/scratch.ts`, migration 29). Only the server can set the flag: it is on the
       checked form of `project.create`, not on the client's command. A folder the user already
       added as a project stays theirs, and then there is no "No project".
     - `thread.create` in it ignores the binding asked for: the thread's `worktree` holds a plain
       folder, `<date>-<last 8 of the thread id>`, with an empty `branch`. The `worktree-create`
       job makes it (`WorkspacePort.createFolder`), so everything that reads the thread's
       directory works unchanged. Checkpoints are unavailable there, as in any folder without git.
     - Deleting the thread asks whether to delete the folder with its files; the cleanup job
       removes only a folder directly inside the project's root (`removeFolder`).
     - `project.remove` and `project.relocate` reject it. Its default account, model and mode can
       be set like any project's; "Start in" is hidden.
     - Web: it is the last group in the sidebar, named from the catalog (`sidebar.noProject`), and
       the palette has "New thread without a project" (`thread.newNoProject`).
     - My calls: the project is made at start, not on first use, so the sidebar always has the
       entry. The folder is named from the date and id, not from the first message as T3 does,
       because the thread exists before its first message.
     - Not done: turning such a thread into a project of its own (T3's "promote"), and moving it
       into an existing project (Claude desktop's change of folder).

314. **A thread without a project can become a project.** Asked by the user on 2026-12-12; it
     is the "promote" that decision 313 left out.
     - `thread.promote` (admin, like `project.create`) makes a project rooted at the thread's
       folder, named after the thread unless a name is given, and emits
       `thread.projectChanged`: the thread moves to the new project with a null `worktree`, so it
       works in the project's root, which is the same folder. The agent's session keeps its
       working directory. Schedules that send into the thread follow it (`moveThreadSchedules`).
     - The server checks the folder on disk first (`checkThreadPromote`), as for a new project.
       Refused: a thread of an ordinary project, one whose folder is not ready or is gone, one
       with a run going or queued, and a folder that is already a project.
     - The folder stays where it is, under `<data folder>/scratch`; "fix path" (`project.relocate`)
       moves the project later if the user moves the folder. Deleting the thread afterwards
       no longer offers to delete the folder: it is the project's.
     - Web: "Make this thread a project" in the thread's menu and the palette (`thread.promote`),
       which asks for the name.
     - Not done: moving a thread into an existing project.

315. **A thread without a project can move into an existing project.** Asked by the user on
     2026-12-12; it is the move that decisions 313 and 314 left out, as Claude desktop changes a
     session's folder.
     - `thread.move` (admin) takes the thread and the project. It emits `thread.projectChanged`
       with `handoff: true`: the thread belongs to the project, works in its root, and its next
       turn starts a new conversation that opens with a summary of the old one, as after an
       account change (05 rule 16). The agent's stored conversation is tied to the old folder,
       so it cannot be resumed in the new one. Schedules that send into the thread follow it.
     - A `thread-cleanup` job in the thread's lane ends the session left in the old folder
       before the next turn. The old folder's files are not copied; it stays on disk unless the
       command says `removeFolder`, and then only that folder inside the scratch root goes.
     - Refused: a thread of an ordinary project, "No project" as the target, a removed or
       unknown project, and a thread with a run going or queued.
     - Web: the thread's menu lists the projects under "Move to project", and the palette's
       "Move this thread to a project" opens the same list. The question about the old folder
       says its files are not copied.
     - My call: only threads without a project move. Moving between two ordinary projects would
       have to decide what happens to worktrees and checkpoints, which nobody asked for.
     - Not done: copying the old folder's files into the project.

316. **Usage and the new-thread account sit in the top bar, beside Arrange and Settings.** Asked
     by the user on 2026-12-12: the two icons at the sidebar's foot move to the top right.
     - The sidebar still owns both (the account menu needs its lists and dialogs) and portals
       them into a second top-bar slot (`useTopbarSlot`, `tools`), so they are there with the
       fixed sidebar, the rail, the hidden sidebar and the board's Projects module alike.
     - My call: Settings is now in the top bar on every page but Settings' own, and the
       sidebar's foot row is gone, since Settings alone would have been left in it.
     - Not there in Settings' pages, where the sidebar is not mounted (as before).

317. **A thread's unsent message is kept as a draft.** Asked by the user on 2026-12-12: text
     typed in a thread's composer was lost on opening another thread, because the thread page
     is made anew for each thread and held the text in its own state.
     - The composer's text is saved per thread in this device's storage
       (`web/src/components/drafts.ts`, key `codeforge.drafts`) as it changes, and read back
       when the thread opens, so it outlives another thread, Settings and a reload. Sending
       empties it, which forgets the draft.
     - My call: drafts stay on the device and are not synced to the server or other clients.
       Only the text is kept; attachments are uploads of the page that made them and are still
       lost on leaving. At most 50 drafts are kept, newest first, so deleted threads' drafts
       give way.

318. **A thread's draft keeps its attachments too.** Asked by the user on 2026-12-12, replacing
     decision 317's "only the text is kept".
     - An attachment is uploaded as soon as it is added, so the draft keeps the server's
       reference to each finished upload (`AttachmentRef`) beside the text. One that finishes
       after the thread was left still joins the draft.
     - On the thread's return the restored uploads are checked with `attachment.urls` once the
       server is reachable: the server drops an upload no message used after a day
       (`attachments.sweep`), so one it no longer has shows as an error to remove and attach
       again, and an image's preview is its signed URL.
     - Uploads still in progress, or refused, are not kept.

319. **Custom modules made with an agent.** Asked by the user on 2026-12-12: make board modules
     from inside CodeForge with an agent's help, without rebuilding or reinstalling the app.
     The modules that ship with the app stay in code. Design:
     `docs/superpowers/specs/2026-12-12-custom-modules-design.md`. Plan:
     `docs/superpowers/plans/2026-12-12-custom-modules.md`.
     - A module is a server-wide record (`CustomModuleView`, `contracts/src/modules.ts`) with a
       name, an icon from a fixed list, a size, the reads it asked for, and the hash of its page
       in the page store (decision 238). It is event-sourced like themes (`module.saved`,
       `module.renamed`, `module.removed`, table `custom_modules`, migration 30). At most 50.
     - On the board its kind is `custom:<id>`. The board rules take sizes through a lookup
       (`SpecOf`, `specsWith`), so contracts stay pure. The server checks `board.set` with the
       saved modules. Deleting a module takes it off the board in the same command. The web
       client learns of the list in `board/customModules.ts`, and a board holding a module it
       has not heard of yet drops only that tile.
     - Agents save with `save_module` and read with `get_module`, which returns how to write a
       module (`server/src/moduleGuide.ts`) only when asked. The injected tool text went from
       1.5 KB to 2 KB for the two tools (`notes/budgets.md`).
     - The page runs in the same sandboxed frame as `show_page` and fills its tile. Its one way
       to the app is `window.codeforge` (`pages.ts`, `MODULE_API`), answered by the tile
       (`board/ModuleFrame.tsx`, `board/moduleBridge.ts`) with this device's own service calls,
       so the device's scopes apply. Only the reads the module listed are answered.
     - Each module keeps up to 256 KB of its own key–value data (`module.data.get`, scope read;
       `module.data.set`, scope run; table `module_data`). It is not event-sourced, and the
       last write wins.
     - Rename and delete are in Arrange's Your modules dialog and the palette
       (`board.yourModules`).
     - Deviations from the design:
       - The `thread` read gives title, status, model, account, branch, context and last
         activity. ThreadView has no cost or token totals, and runs are not in the shell state,
         so there is no separate `runs` read. Cost comes from `usage`.
       - `pullRequest` is the thread's branch's pull request (`git.pullRequestStatus`), because
         no service lists a project's pull requests.
       - The internal `module.save` command carries only the record, which already names the
         thread.
     - Asked by the user on 2026-12-12, after a security review: a module page keeps the same
       freedom as a `show_page` page. It may load https scripts, styles and images, and may
       navigate its own frame, so a module that reads files could send them elsewhere. The user
       makes their own modules through their own agents, which can already read those files
       and use the network. This must be closed before the market lets other people's modules
       in (TODO.md).

320. **The MCP module lists each section's most used servers first.** Asked by the user on
     2026-12-12. Within a section (decision 310) the servers go by the call count their rows show:
     the project's calls (decision 276), or the thread's own until those arrive
     (`mcpGroups`, `mcpRowUse` in `web/src/components/workspace/mcp.ts`). A server turned off
     counts none, since its row hides its count, and a tie keeps the old order (alphabetical, off
     last). Rows now move when a call changes the counts, which decision 275's fixed order
     avoided; the counts are read again only when a call starts or ends.

321. **Threads in the sidebar lead with their agent's logo; projects show a folder.** Asked by the
     user on 2026-12-13, after a sidebar they liked better. Each thread row starts with its
     account's logo (`ThreadIcon`), always, not only when two accounts are on as decision 183's
     badge did; that badge at the row's end is gone. The status dot moves onto the logo's upper
     corner and shows only while the thread is running, waiting or failed, as in the rail
     (decision 220); the account's mark keeps the lower corner (decision 251). A project's header
     reads in the normal text colour at 13 px with a folder, open or shut as its list is, and its
     threads' logos line up under the folder. Rows outside a project (Pinned, Settled) keep the
     shallow indent.

322. **A running thread's row has a light running round it.** Asked by the user on 2026-12-13, so
     a thread at work stands out in the sidebar. While a thread's status is `running`, its row in
     the list, and its logo in the rail, gets `thread-running` (`web/src/styles.css`): a faint
     accent tint and edge, and a bright arc with a fading tail that circles the edge every 2.2 s
     (a conic gradient turned through a registered `--trace-angle`, masked to a 2 px ring). With
     less motion asked for, only the tint and edge stay. Waiting for input and errors keep their
     coloured dot only, so the moving light means just one thing: the agent is working.

323. **Custom modules get powers: the agent's work, acting, writing files, running commands and
     the internet.** Asked by the user on 2026-12-13, after an agent refused modules (a
     shorts-maker, a game-dev board, a table browser) that the page API could not support; the
     user asked for the platform, not those modules. Design in
     `docs/superpowers/specs/2026-12-13-module-powers-design.md`.
     - Two new reads, `image` (a picture in the folder, as a data URL up to 8 MB) and `limits`
       (the account's usage windows, watchable). Five powers, beside the reads in one `uses` list
       on `save_module` (`reads` is still taken): `feed` (`read`/`on` of `items`, `runs`,
       `asks`: the thread page's own store, strings cut to 8 KB, items sent as they change),
       `act` (`send`, `compose` into the message box, `answer` an approval of this thread,
       `stop`, `preview` an http(s) address), `write` (`files.write`, text or base64 up to
       8 MB), `run` (`terminal.exec`: the thread's shell and account environment in its folder,
       output 1 MB per stream, 100 ms to 2 min, the process group killed on timeout and
       recorded so a restart reaps it) and `network` (the page served with a wider content
       policy: http(s) scripts, styles, media, frames, `fetch` and WebSockets).
     - Who turns them on: `act`, `write` and `run` start off and only the user turns them on, in
       Arrange → Your modules (`module.setPower`, admin; it emits `module.saved`). A security
       review found that otherwise an agent, perhaps misled by something it read, could make a
       module that runs commands or answers its own thread's approvals, getting round Ask
       first; the user chose this over powers that are on at once. A power the module already
       had keeps its switch when the agent saves the same page again; a new page, or a power asked
       for anew, starts off, since the user granted the code they had (a second review's
       finding: otherwise the agent could swap the page after the grant). `feed`
       and `network` start on. `save_module` tells the agent which powers wait, so it can tell
       the user. A switched-off power is refused with that reason.
     - Deviations: `files.write` uses the `files-write` scope and `terminal.exec` the `terminal`
       scope, so a device's scopes still bound what its tiles do. Decision 240's "the To-do
       module is the only place a client writes a file" no longer holds: a module with `write`
       writes inside the folder (never outside, through a temporary file and a rename, and
       never in a git folder: judged on the real path, links followed, by name in any spelling
       the file systems accept (nested repositories too), by lying inside the folder's real
       `.git`, and by device and inode; checked before and after making folders and before the
       rename). A network page keeps the opaque origin (`sandbox="allow-scripts"` only), so it
       cannot reach CodeForge's own API, and some embeds that want their own origin's storage
       fail. The network flag is part of the page's signed address, so a page cannot ask for it.
       Old module records read as having no powers.

324. **Settings open in a window over the page, not as pages of their own.** Asked by the user on
     2026-12-13, as T3 Code does it. Replaces decision 184's Settings page, whose menu took the
     project sidebar's place and had a Back link. The gear in the top bar, the palette's
     Settings actions, Onboarding's Set up and an account's All settings open a modal window
     (`web/src/components/settings/SettingsDialog.tsx`) with the menu and its search on the left
     and the page on the right; Esc (after clearing a search), its close button or a press
     outside closes it, and the page behind stays as it was. Where it stands (page, one
     account, the setting a search hit points at) is held in a small store
     (`settings/settingsDialog.ts`), not in the address, so the pages keep their
     `/settings/...` names only as identifiers. Deviation: Settings no longer have addresses
     of their own; an old `/settings/...` address (a bookmark) opens the window at that page
     over the home page. The window loads on demand in one chunk with the Schedules page
     (decision 270).

325. **The thread's top bar loses Settle, and Edit layout reads "Add modules".** Asked by the user
     on 2026-12-13. The checkmark that settled the thread from its top bar (decisions 214, 217)
     is gone; settling stays on the sidebar row's menu, in the palette and on Mod+Shift+S. The
     arrange button keeps its grid icon and now shows the words "Add modules", what people
     open it for; its tooltip and the palette action keep "Edit layout", since arranging also
     moves and resizes modules.

326. **The agent's work in the thread reads as a rail of steps.** Asked by the user on 2026-12-13,
     from a screenshot of another agent app: steps with green checks joined by a line. The
     commands, tool calls, web searches and fetches, file changes and reasoning between the
     agent's text, asks and steers now sit on one rail (`web/src/components/workSteps.ts`,
     `Steps.tsx`), each with a mark beside its row: a filled check once done, a ring that turns
     while it runs (still under reduced motion), a cross when it failed, a command exited
     non-zero or a tool reported an error, a dash when stopped, a quiet dot for finished
     reasoning. The line below a done step is green. The marks replace the rows' Running,
     Failed and Interrupted badges and the red dot (each mark carries its word for screen
     readers and as a tooltip). Commands run back to back still fold into one "Ran N commands"
     step as decisions 223 and 247 have it; its mark is the liveliest or worst of its
     commands, and open, its rows are a rail of their own. A plan's (to-do list's) entries use
     the same marks, done ones muted rather than struck through, and a subagent's work inside
     its card is drawn the same way. The rows keep their icons (decision 257).

327. **The MCP module's rows get logos, a day's activity line and the account switch at full
     size.** Asked by the user on 2026-12-13 with a mock-up: each server as a bordered logo tile,
     its name, "24 calls · 2m ago", a line of its activity, and its switch. The user chose logos
     fetched as servers are added over a bundled logo set (the web bundle had 6 KB left).
     - Logos: the server fetches them (`server/src/mcp/icons.ts`) and clients get them as data
       URLs from `mcp.icons`, so a page never reaches another site. A server is looked up by name
       in a fixed list of sites (Google's apps point at their product logos); a local server
       that runs elsewhere and is not on it uses its own address's site. So an agent's or a
       repository's choice of name or address never picks where the server goes: a project
       `.mcp.json`'s address is not used. The site's page is read for its icons (the largest
       given size, a scalable one, the apple-touch-icon), then `/favicon.ico`; https only, no
       address on this machine or its network (each hop's name is looked up and refused if
       any address it gives is not public, and the request goes to that vetted address, so a
       name cannot change its answer in between), redirects followed by hand and checked, 512 KB a
       page, 48 KB a logo, 6 s a request. Logos are kept in `mcp-icons/` in the data folder;
       a site with none is asked again after a week. A server with no logo keeps its tinted
       letter. Tests and replay-only runs fetch nothing.
     - Activity: `mcp.usage` now gives each tool name its latest call and its calls in each of
       the last 24 hours; a row draws them as a line filled below in the accent, with the
       counts per tool (decision 276's bars) as its tooltip, and shows only in a tile wide
       enough (a container query). Until the project's counts arrive a row draws this thread's
       own calls the same way.
     - The line under a name reads the calls and when the last was, in place of the last tool's
       name; the switch is the standard size. The summary line and the sections stay
       (decisions 275, 310).
     - Deviation: this is the server's third request to the internet on its own, after model
       prices and Claude's usage windows (decisions 229, 256).

328. **The MCP module no longer lists CodeForge's own tools.** Asked by the user on 2026-12-14.
     The "CodeForge · built in" row (decision 275) showed the loopback tool server every thread
     gets (`server/src/agentTools.ts`, decisions 158–163); it is part of the app, has no switch
     and is not one of the user's servers, so `mcpServers` leaves it out, and calls to it (Claude's
     `mcp__codeforge__…`, Codex's `codeforge: …`) no longer add it back as a server only its calls
     show. It no longer counts in the module's summary or its "in use" chip. The tools themselves
     are unchanged, and their calls still show in the thread's timeline.

329. **The images an agent looks at, makes or gets from a tool show in the thread.** Asked by the
     user on 2026-12-14, with a screenshot of the Codex app: "Viewed 4 images" over a strip of
     thumbnails. Codex reported them all along; the adapter dropped `imageGeneration` items,
     kept only the path of an `imageView`, and only the name of a tool call that returned one.
     - **The server keeps a copy when the item completes** (`server/src/agentImages.ts`, in
       `<data>/images` by content hash). Agents draw each screenshot over the last and clean up
       after themselves: of the 1,296 files viewed in two weeks of the user's Codex sessions,
       601 were gone. The copy is made at once, in the event's own turn, so the item carries its
       name (`images: [{ image, path? }]` in the payload, `keptImages` in the contracts). The
       adapter asks the host (`keepImage`) and still reads no files itself.
     - Only PNG, JPEG, GIF and WebP by their first bytes, at most 20 MB, at most 12 from one
       tool call. An image a tool gives as a web address is not loaded (decision 237). One that
       could not be kept is named by its path, as are those from before this decision.
     - A client asks for copies by name (`image.urls`, scope `read`) and gets signed
       ten-minute addresses; it can never ask for a file. Copies no thread still lists (a
       deleted one's too) go after a day. On Windows a network path is not opened, WSL's aside. The same
       now holds for an image a reply names, unless the thread's own folder is on that share.
     - **An image a reply names** (decision 237) falls back to the copy this thread's agent
       reported for that same path, so one in Downloads or another project shows if the agent
       looked at it or made it. Otherwise the folder rule stands.
     - Images viewed in a row share one step, open until folded; a generated image is drawn
       larger, a tool's own under its row. A click shows one over the page.
     - Codex only for now: Claude's and ACP agents' tool images are not carried yet.

330. **The thread stops following its newest output only when the reader scrolls up.** Found while
     showing decision 329: images that loaded between the view's own scroll to the end and its
     event made the thread think the reader had left, and it stayed partway with the jump
     button showing. Being away from the end no longer counts by itself; moving up does
     (`web/src/components/followBottom.ts`).

331. **A Codex thread shows its speed and lets the user change it.** Asked by the user on
     2026-12-15: 6.3 Astra has a fast mode and CodeForge showed no sign of it. Their threads were
     in fact already on Fast, at twice the usage, because `service_tier = "fast"` in Codex's
     `config.toml` applies to every thread that names no speed.
     - **The speeds come from Codex** (`model/list`'s `serviceTiers`: Fast, Ultrafast), per model,
       with its own names and descriptions, so a new one needs no change here. Standard is ours
       (`STANDARD_SPEED`), offered only where there is another speed; Codex's word for it in a
       request is `default`. A model with none, and other providers, show no picker.
     - **The picker sits after Effort** and shows with the account's default model too. Until a
       speed is chosen it reads "Default (Fast)": what the config gives, read with `config/read`
       when the account is checked. The same read marks the config's model as the default one,
       since that is what runs when none is chosen.
     - The choice is the thread's (`modelSelection.speed`, absent for the default), applies from
       the next message, and stays through a change of model or account that offers it.
     - **A resumed thread is always told its speed.** Codex keeps a thread's last speed and brings
       it back on resume, so a thread would stay on Fast after the user took it out of the
       config (checked against 0.177.4). The thread-wide `serviceTier` is sent, not
       `serviceTierForTurn`: Codex writes it to its history, where the Usage window reads speed.
     - Limits: the picker's "Default" is read for the home folder, so a project's own
       `.codex/config.toml` may differ, and an edit to the config shows at the next check of the
       account. If an account's catalog sets a default speed of its own and the config none (no
       model does today), a resumed thread runs at Standard.

332. **A Codex account has a default speed for its threads.** Asked by the user on 2026-12-15, to
     set Standard once rather than on each thread (decision 331).
     - It is the account's (`speed` on the account, its page's Models section), not part of the
       default model for new threads (decision 246): that one applies only on its own account,
       and the user's is a Claude account, so it would never have reached the Codex threads they
       start by picking the account.
     - It is read when a turn starts (`speedFor`), not copied onto a new thread. So it also
       covers the threads already there that have no speed of their own, from their next message,
       and a thread moved to the account. The order: the thread's speed, the account's, then
       Codex's config; each only where the model offers it.
     - The thread's picker says which applies: "Default (Standard), from this account".

333. **A Sub-agents module on the board.** Asked by the user on 2026-12-15: what a thread's
     sub-agents are doing, their tokens in and out and their state. The user picked "A, rows" from
     four drawings (rows, cards, a timeline, a table).
     - **The module** (`subagents`, `web/src/components/workspace/SubagentsPanel.tsx`, its rules
       in `subagents.ts`) has a row per subagent item: its state, its name, a running timer, what
       it is doing now, tokens in and out, tool calls, type and model. Those at work come first;
       a row opens on its task, its last six steps and its result or error. "In" counts cached
       tokens, with the split as a tooltip. It rides in the Usage chunk (decision 262).
     - **The data sits on the subagent item's payload**, which the thread already keeps:
       `inputTokens`, `cachedTokens`, `outputTokens`, `toolUses`, `model`, `prompt`,
       `background`, `leftRunning`. No new table, event or request. Items from before have none.
     - **Claude's tokens.** A subagent's messages carry a placeholder as their output (2 to 6
       tokens, checked live with CLI 2.1.347), and its last message may not be sent at all. While
       it runs, its output is estimated from the CLI's `task_progress` figure (the latest
       request's input and output together). When it ends, the exact totals are read from the
       transcript the CLI names in `task_notification` (`server/src/usage/agentTokens.ts`, up to
       32 MB, each request once). Its last request is written a moment after that message, so
       it is read again, for at most 0.6 s, until it ends with the request the message counts;
       the session's later messages wait meanwhile. A transcript with less than was seen is
       not used.
     - **Background subagents no longer show as done when they are launched.** The call's result
       comes at once (`async_launched`); the item now stays open until `task_notification`.
     - **One still running when the turn ends** closes as stopped with `leftRunning`, and reads
       "Left running in the background". Its later work is dropped instead of landing in the next
       turn. Following it needs `pendingBackgroundWork` and wake runs, still set aside.
     - **Codex's subagents** are threads of their own whose notifications come on the same
       connection (checked live with CLI 0.177.4); the adapter dropped them. They now nest under
       one item per agent, with their own token totals. Calls that only wait for, list or message
       agents add no row. An agent given more work after it ended gets another row with that run's
       tokens, since an ended item is final.
     - A Codex subagent's approval requests were refused, as they come from a thread other than the
       session's own; decision 334 shows them.

334. **A Codex sub-agent's approvals show in the thread.** Asked by the user on 2026-12-15, after
     decision 333 found them refused unseen: the adapter took only requests that named the
     session's own thread, and a subagent's name the subagent's (checked live, CLI 0.177.4).
     - A request from a subagent at work in the turn opens an ask in the thread like the main
       agent's (03: routed back to that subagent), answered, withdrawn and granted by the mode the
       same way. One from any other thread is still refused.
     - When the turn ends, a subagent's unanswered requests are refused: it works in a turn of its
       own, so Codex does not withdraw them, and it would wait for good.
     - The card names the subagent (`detail.agent`), Claude's too, which decision 109 left open.

335. **Usage reuses parsed requests across server restarts.** On a 5.7 GB history, 6.85 s of
     the original 6.92 s request went to reading transcripts. The in-memory cache from decision
     229 was lost on restart and invalidated every day.
     - The reader skips known Codex compactions, messages and tool results by their headers
       before buffering large lines. Other layouts go through the usual marker checks. Context,
       tier changes and token snapshots still reach the parser in order.
     - The server keeps parsed token records and their request, session and model identifiers
       in its private `usage-cache` directory. Each filename is a hash of the parser version,
       provider, path, size and modification time. The cache omits message bodies. A changed
       transcript is read again, obsolete entries are pruned, and a missing or corrupt cache
       falls back to the original files. Each read applies the current cutoff before merging
       duplicates and resolves account ownership and prices again.
     - Prices load alongside history. When there is a usable table and its daily refresh takes
       over 250 ms, the current request can use saved rates while the refresh finishes. The
       first download still waits for prices or the existing timeout.

336. **Steering works on Claude and Codex, and from the queue.** Asked by the user on 2026-12-15.
     Replaces "steering stays off" in decisions 51 and 85: both providers' read confirmation was
     checked live (Claude Code 2.1.347, Codex 0.177.4), and both agents changed course mid-turn.
     - **Claude:** the message goes to the CLI under a uuid, and `command_lifecycle: started` says
       the agent has it, after the tool call under way. A CLI without `msg_lifecycle_v1` refuses
       the steer, which is then queued when the turn ends.
     - **Too late for the turn,** the CLI runs the message by itself right after the result, with
       no moment to take it back. Queueing it again would run it twice, so the turn's end is held
       and the same run goes on (`providers-claude/src/steering.ts`).
     - **Stop** withdraws unread steers (`cancel_queued`), and the core queues them. A CLI that
       keeps one is ended, so it cannot run after the Stop.
     - **Codex:** `turn/steer` with our message id, read when that id shows in a `userMessage`
       item. A refusal (a review, a compaction) leaves it to be queued.
     - **`run.steerQueued`** takes a queued message into the running turn ("Steer now" beside
       Cancel, and in the palette). It is dated when steered, so it shows where the turn was, and
       one that is queued again goes by that date. `run.dequeued` has `steered`, so the text does
       not return to the composer.
     - Steers carry attachments. Slash commands are queued, never steered (04). Enter still
       queues and Mod+Enter steers; a setting for the default is still open (`TODO.md`).
     - ACP agents still cannot be steered.

337. **The composer has two rows of controls.** The user chose layout E on 2026-12-15.
     - Account, model, effort and speed sit above the draft. The compact buttons show the
       effective effort and speed when known. Their menus still distinguish a default from an
       explicit choice. Account switching stays locked while work is running or queued.
     - Attachments, agent mode and access stay below the draft with Steer, Stop and Send.
       The controls adapt to the chat tile's width. In a narrow tile the account logo and
       Steer icon keep their full accessible names.

338. **The preview can be maximized and closed.** Asked by the user on 2026-12-15.
     - **Maximize** fills the window under the top bar, which keeps the Mac window's buttons and
       its dragging. Escape or the same button puts it back. Escape pressed inside the page goes
       to the page, so the button always shows.
     - The panel goes on the browser's top layer (decision 304) instead of being moved in the
       document, as a moved frame loads its page again. Checked in Chrome: one load through
       maximize and restore, with the typed text and the scroll kept.
     - **Close** clears the thread's preview address, so it closes on every device (decision 155).
       The Preview tab stays; Edit layout removes it.
     - Both are in the palette. Reload and Open in browser are icons now, so the bar fits a row.
     - The panel loads on first use. The total script budget went from 420 to 425 KB (it was
       419.8 before this change); the entry script shrank.

339. **The rest of the thread page follows the message box.** Asked by the user on 2026-12-15,
     after decision 337.
     - Fields in a tile are raised like the message box (`Input` and `NativeSelect`
       `tone="raised"`: focus lightens the border, with no ring), and plain buttons are filled
       (`Button` `variant="filled"`), which the message box's own buttons now use too.
     - A module's top row of controls is `TILE_BAR`, and what modules show keeps the title
       bar's 12px inset.
     - Messages, approval cards, command cards and the queue bar have the message box's 16px
       corners. A reply's icons are evenly spaced and end at the text's edge.
     - The terminal has no tab strip until one is open. MCP rows are smaller, with a plain
       heading, and the usage bars end together.
     - Settings and dialogs keep the outlined look.

340. **Opening a thread or a terminal puts the keyboard in it.** Asked by the user on 2026-12-15.
     - A new thread, or a change to another one, focuses its message box with the caret after the
       draft. It happens once per visit, so a redrawn board never takes focus back, and not on a
       touch screen, where it would raise the on-screen keyboard.
     - A terminal takes the keyboard when it is opened, picked from its tabs, or brought forward
       by a project action or a Run button, and so does an account's sign-in terminal. A terminal
       that was already there when the thread opens does not.
     - The Terminal shortcut (Mod+`) focuses the current terminal, or with none open the button
       that starts one.
     - `useThreadStore` no longer hands out the last thread's store for one render after a change
       of thread: that drew the old message box, which took the focus and was then replaced.

341. **Every image in a thread opens larger inside the app.** Asked by the user on 2026-12-15.
     - A sent message's image was a link to a new tab, which the Mac app hands to the browser. It
       now opens in the viewer agents' images already had (decision 329), and so do the message
       box's attachments and the local images in replies. Esc, or a click anywhere, closes it.
     - An image that is a link's content still follows the link, and remote images stay links
       (decision 237).
     - A sent image whose address has expired asks for a new one, at most three times.

342. **Claude models show their full names, read from the CLI.** Asked by the user on 2026-12-15:
     "Opus" did not say which Opus.
     - The bundled list had only the aliases `opus`, `sonnet` and `haiku`. The CLI lists its models
       when it starts ("Opus 5.5", and older ones such as "Opus 5"), so the account check and
       Refresh models now read that list (`probeClaudeModels`). No message is sent, and the CLI is
       stopped once it answers. Names follow the CLI, so an update brings new ones by itself.
     - The ids are the CLI's, so a thread set to `opus` keeps its choice and moves with the alias;
       an older version has its full id and stays put.
     - "Default" names the model it runs, "Default (Opus 5.5)", for any account whose list marks
       one, Codex included, which replaces the "default" hint on that model's own row. The
       CLI's own "default" row is not listed as a model.
     - An account with its own list (decision 292) keeps it. The bundled names show only until the
       CLI has answered once.

343. **Claude threads have the skills set up on this machine.** Asked by the user on 2026-12-15:
     skills in the Claude desktop app did not show in CodeForge.
     - They are the user's own (`~/.claude/skills`) and those Claude syncs from each claude.ai
       account (`~/.claude/skills/synced/<account>`). Every Claude account gets all of them: the
       user sees skills as independent of the account, so there is no list or switch per account.
       The user's own wins a shared name, then the newer of two accounts' copies.
     - `settingSources: []` stays, because loading the user's settings would bring hooks and
       permission rules too. The server instead keeps a plugin of links in
       `<data>/skills-plugin` (`server/src/skills.ts`) and passes it to the session. It is brought
       up to date when a session opens, so a new skill shows from the next session.
     - The CLI names them `skills:<name>`. Some lean on tools only the desktop app has.
     - Left out: a repository's own `.claude/skills`, which is not the user's content, and the
       skills of Claude Code's plugins.

344. **The arrow keys go through images shown together.** Asked by the user on 2026-12-15.
     - With an image open larger, the left and right arrows, or a button at each side of the
       window, show the one before or after it, and go round at the ends.
     - The images are those of one strip: one "Viewed images" step, one sent message, or the
       message box. A reply's images still open one at a time, as each stands alone in its text.
     - The viewer is fetched the first time an image is opened, as the entry script was at its
       ceiling (280 KB).

345. **Claude threads run on Claude Code's own prompt, with the CLAUDE.md files.** Asked by the user
     on 2026-12-15: whether "remember that" works in CodeForge.
     - The Agent SDK sends a short prompt of its own unless the host asks for Claude Code's. The
       short one loads the saved memories but does not say how or where to save one. The adapter
       now asks for the `claude_code` preset.
     - `settingSources: []` (05) also left out every CLAUDE.md, the user's and the project's. It
       stays, as the settings would bring hooks and permission rules. The server reads the files
       (`server/src/claudeInstructions.ts`) and adds their text to the prompt.
     - The user's own comes from the account's folder, or from `~/.claude` when the account has
       none. The project's are read from the repository's root down to the thread's folder, with
       `.claude/CLAUDE.md`, `CLAUDE.local.md` and `@file` imports. A project's file cannot import
       one from outside the project: Claude Code asks first, and here nobody is asked.
     - The CLI may record a conversation's prompt and reuse it, so a thread already begun can keep
       the old one until it is compacted. New threads have it at once.
     - Left out: `.claude/rules`, and a CLAUDE.md in a folder below the thread's, which Claude
       Code reads only when it works there.

346. **Codex threads read a folder's CLAUDE.md when it has no AGENTS.md.** Asked by the user on
     2026-12-15: most of their projects have only a CLAUDE.md, so Codex ran without their rules.
     - The adapter passes Codex's own `project_doc_fallback_filenames` as each thread starts or
       resumes, with CLAUDE.md after any names the user's config has. The user's `config.toml` is
       not changed. When that config cannot be read, nothing is passed, so it is not overridden.
     - An AGENTS.md in the same folder still wins. Codex stops reading project instructions at
       `project_doc_max_bytes` (32 KB unless the user sets it), and does not follow `@file` imports.

347. **Tool calls share one line that names the current one.** Asked by the user on 2026-12-15: a
     turn with many MCP calls and edits filled the timeline with a row each.
     - Only commands used to fold together (decision 223), and any other tool ended the fold. Now
       commands, file changes, searches and every other tool made back to back share a line, with
       the reasoning between them. The agent's text, an ask, a plan or a subagent still ends it.
     - While the agent works the line names the call it is on, with the count so far. Between two
       calls it keeps the last one's name and its turning mark, so it does not flicker. Afterwards
       it says "21 tool calls" ("Ran 5 commands" when they were all commands), and how many failed.
     - A click lists the calls. They start folded, where decision 223 had them expanded; "Keep
       tool calls expanded" still lists them always, and a device that turned it on keeps it.
     - Images the agent looked at, and tools that returned images, stay out of the fold.
     - The frame for an agent's page is fetched the first time one is shown, as the entry script was
       at its ceiling (280 KB).

348. **The light round a running thread's row keeps one speed.** Asked by the user on 2026-12-15:
     it seemed to go half way, stop, and go again.
     - Decision 322 turned a conic gradient at a steady angle. On a wide, short row that rushes the
       light along the long edges and slows it at the ends. It is now an SVG outline whose dashes
       move by distance, so it flows evenly at any row width and bends round the corners.
     - Eight dashes of different lengths share a centre, so both ends fade. A lap takes 4 s, where
       it took 2.2 s. The tint, the edge and the reduced-motion behaviour are unchanged.

349. **Projects can be renamed, and an agent can give a thread a new title.** Asked by the user on
     2026-12-15, with T3 Code's "Regenerate title" as the model.
     - A project's menu has "Rename project…"; a right-click on its row now opens that menu too.
       Only the name in CodeForge changes, never the folder. It needs the same access as renaming
       a thread. "No project" keeps its name.
     - A thread's menu has "Generate new title". The thread's own account is asked, in one call
       outside the conversation, with the first message and the latest ones (about 10,000
       characters). It replaces a name the user gave, as they asked for it, and works with "Name
       threads with the agent" off. A name given while it is being written stays.
     - Only Claude accounts can answer such a call so far (`oneShot` in an account's
       capabilities). On other accounts the item is off and says why: the conversation is not sent
       to another provider instead.
     - The desktop app has no `window.prompt` (Electron throws), so renaming a thread or a
       terminal, making a thread a project and fixing a project's path did nothing there. They now
       ask in a window of the app's own (`askText`).

350. **A thread on its account's default model has an effort too.** Asked by the user on
     2026-12-15: a Codex thread on "Default (GPT-6.3-Astra)" showed no effort to choose.
     - The picker needed a model chosen by name. It now offers the efforts of the model that runs,
       as the speed does (decision 331), and choosing one leaves the model on the default. The
       pickers for new threads' default model do the same.
     - "Default" names the level in Codex's config (`model_reasoning_effort`) where the model takes
       it, else the model's own. It is read when the account is checked, like the speed.
     - Codex keeps the last effort it was sent, through a resume too. So going back to the default
       sends the default's level, and a resumed thread on the default is put back on it.

351. **The board resizes with tiles folded and sides hidden, and Edit layout keeps folded tiles
     folded.** Asked by the user on 2026-12-15: modules often could not be resized, and Arrange
     opened every collapsed one. This replaces those limits of decisions 218 and 244.
     - The gap handles went away whenever a tile was folded or a side hidden, since the tiles drawn
       are not where the saved board has them. Now a drag tries each edge of the saved board at
       each line, draws each result, and takes the one that puts the edge held nearest the pointer
       (`web/src/board/resize.ts`). On a tie the tile's own edge wins, then the smallest change.
       Folds stay per device, and the saved board is still a normal board.
     - A neighbour at its smallest used to block the drag. It is now pushed along, with the ones
       behind it, until one has room to spare (`pushed` in `grid.ts`).
     - A drag past the limit used to be refused, and nothing changed. It now goes as far as it can.
     - A side that cannot move, such as one between two folded bars at the top, has no handle.
       A handle is 10 px wide to catch, over a gap of 6 px.
     - In Edit layout the pointer, the borders and the preview go by the rows as drawn, with bars
       at 34 px. A module dropped where a folded tile has its saved cells takes half of that tile.
       Edit layout still shows every side (decision 194).
     - The total script budget went from 425 to 430 KB: it was at 424.7, and this adds 1.2.

352. **Codex conversations resume by id alone.** Reported by the user on 2026-12-15: a thread left
     until its idle session closed could not be picked up again, and Retry failed the same way.
     - `thread/resume` was sent the carried file's `path` (decision 263). Codex 0.177 marks that
       field experimental and refuses it ("requires experimentalApi capability"), as CodeForge does
       not ask for the experimental API. Every Codex thread failed once its session had closed.
     - The carry already puts the file where Codex looks, so the id is enough. Checked live with
       Codex 0.177.4: a rollout copied into a fresh `CODEX_HOME` resumes by its id. The experimental
       API stays off, since its fields may change in any release.
     - A run that fails with the code `internal` now shows its message in the thread, and the server
       log has the message of every failed job. Both said only that something went wrong.

353. **Cmd+H hides the Mac app.** Reported by the user on 2026-12-15. macOS gives an app this shortcut
     only through a Hide item in its menu, and the desktop app's own menu had none. It now has Hide,
     Hide Others and Show All, on macOS only. The tray, links and notifications show a hidden app
     again before focusing its window.

354. **Folded tiles hold one row, resizing shows live, and a drag in a column reorders it.** Reported
     by the user on 2026-12-15: modules still could not be moved and resized well after decision
     351. On the reported board (a full column of five, three folded) one border had three places
     to go.
     - A folded tile kept its modules' minimum rows on the saved board, so three bars held 6 of 12
       rows. It now needs one. `boardProblem` no longer refuses a low tile, only a narrow one; the
       web client keeps open tiles at their minimum (`checked` in `grid.ts`), and a tile saved as
       low as a bar takes the rows it needs where it is open (`withRoom`). That is worked out when
       drawing, so opening and folding a module save nothing.
     - Edits start from the sizes drawn (`asDrawn` in `folds.ts`): an open tile keeps the rows it
       was shown with when it moves. The cost: once the board is edited, a folded tile may open at
       its smallest size, not the one it had.
     - Tiles pushed along could pass each other. They now keep their order (`pushed`).
     - A resize draws the board as it goes, in place of the dashed preview.
     - In Edit layout, a tile dragged over another in its own column goes over or under it, by the
       half the pointer is on, and all keep their heights (`column.ts`). Before, the same drag
       swapped, slid, squeezed or joined from one few pixels to the next. Tabs are made from the
       middle of a header. The column's top and bottom are its first and last places, so docking
       at the top or bottom is done from another column. Moving still needs Edit layout (218).
     - The entry script was at its 280 KB ceiling, so Edit layout's bar (`ArrangeBar.tsx`), the
       double-click's `AddMenu` and the Your modules list load on demand from the Usage chunk, as
       the To-do module does (decision 262).

355. **A Codex conversation open in another app goes on in a fork.** Reported by the user on
     2026-12-15: a thread failed with "already has an active writer" on every retry, also after a
     restart. They want the Codex and ChatGPT apps open beside CodeForge with nothing breaking.
     - Codex lets one program at a time write to a conversation (`~/.codex/thread-writer-locks`),
       and the Codex app keeps every one it has loaded, idle or not. It had taken this one nine
       seconds after CodeForge closed its idle session.
     - When `thread/resume` is refused for that, the adapter sends `thread/fork` with the same
       settings, and the thread goes on in the copy. Checked live with Codex 0.177.4: the fork
       works while another process holds the original, and the next request to the model has the
       old messages. The original stays the other app's, so turns made there afterwards do not
       show here. The Codex app lists both.
     - If the fork fails too, the run fails with the new code `conversation_in_use`, which says to
       quit that app. Never a fresh conversation.
     - A fork's file holds only what is new and points into the original's (`history_base`), and
       Codex refuses it without that file. So moving a thread to another account now carries the
       originals too (`carryCodex`); before, a thread that had been rolled back could not move.

356. **The Sub-agents module shows each sub-agent as a Pixeling.** Asked by the user on 2026-12-15,
     with a picture of the row they want: the character at the left, the name and state on top,
     tokens, tools and model below. It replaces the rows of decision 333; what a row opens on stays.
     - **The drawing is Pixelings' own** (`web/src/pixelings/`), ported to TypeScript from
       `host/deck` of Pixelings Core: Clawd or, on a Codex account, one of the Codex dots, with the
       hats, accessories, colours and fifteen scenes. 400 frames compared with the original's were
       the same to the pixel. Left out: Grok bots, fire, flashes and the other keys. Pixelings is
       GPL-3.0 and Invisionnaire's own, as CodeForge is; each file names where it comes from.
     - **A look comes from the item's id alone**, so it is the same after a reload and on every
       client, and nothing is stored. Two may share a hat.
     - Working, he types at his laptop; left running in the background, he waits; done, failed and
       stopped, he is still with his eyes shut, and a failed one has a red frame. The words under
       him are in the catalogs, in letters the pixel font has. He is drawn about eight times a
       second, only while in view, and stands still with reduced motion.
     - **The bar over his hat is how full his context is**, from two new fields on the item's
       payload, `contextUsed` and `contextWindow`. Codex gives both as it works. Claude's CLI
       reports a model's window only when a turn ends, so sub-agents that end in a session's first
       turn have no bar: it is left out, never guessed.
     - In is the arrow up and out the arrow down, as in the picture. The sub-agent's type moved
       into the row's details. The sweep over running rows is gone.
     - The app's script budget went from 430 to 440 KB.

357. **A sub-agent left running is followed to its end.** Reported by the user on 2026-12-15: three
     background sub-agents stood at 9, 8 and 4 tool calls after they had finished with 60, 72 and
     90. Decision 333 closed such a row with its turn and dropped all that came later.
     - The adapters keep the turn a sub-agent was started in and go on reporting to it, also
       between turns and during later ones: tools, tokens, context, then how it ended and its
       result. Claude's and Codex's both.
     - A settled run takes nothing else (`decideAdapterReport`). The row stays `stopped` with
       `leftRunning` until it ends, so nothing of a settled run is open; a step of the sub-agent's
       is added once it is over.
     - A session with such a sub-agent is not idle (`backgroundWork`), so it is not closed under it.
       When the session ends, what still worked in it reads as stopped. One whose turn the user
       stopped is not followed.
     - After a server restart, rows still marked as left read "Ended": their process is gone and how
       they ended is not known. This settles rows from before this decision too.
     - A Claude sub-agent that asks for permission while no turn runs is refused, as Codex's is; it
       was left waiting for good.
     - Still set aside: wake runs. What the main agent says by itself when a background sub-agent
       reports back, with no turn running, is not shown.

358. **Finished sub-agents can be taken off the module.** Asked by the user on 2026-12-16. "Clear
     finished" in the module's top line (and the palette) clears every one that ended; the × on a
     row's picture, shown on hover or focus, clears that one. Those at work stay, left running too.
     - `thread.clearSubagents` marks the items (`cleared` on the payload, through `item.updated`),
       so it holds after a reload and on every client. The totals count those listed. The cards in
       the conversation and the usage figures are untouched. There is no undo.

359. **A file link opens wherever the file is, and Codex's file markers are links.** Reported by the
     user on 2026-12-16: a PDF, a zip and a folder Codex had made in Downloads each answered "That
     path is outside the project", and the PDF's marker stood in the reply as raw text. Decision 303
     sent every link to the editor, which takes only the thread's own files.
     - Links in replies and in the terminal call `files.openLink` (`server/src/fileLinks.ts`). The
       thread's files still go to the editor. Documents (PDF, images, office files without macros,
       sound, video) open in their usual app, wherever they are. A folder, and any other file
       outside the thread's folder, is shown in the file manager and not opened, so a click never
       runs something an agent names. Symlinks are followed before this is decided.
     - A folder is shown by selecting its first entry: opening it could start a program, since a
       macOS app is a folder. On Linux the folder opens.
     - It happens on the server's computer, as the editor does. `files.openInEditor`, reading and
       writing stay inside the thread's folder; on Windows no network path is opened.
     - `:codex-file-citation{path="…"}` is drawn as a chip with the file's name
       (`web/src/components/codexCitations.ts`), except in code.

360. **Artifacts: pages, documents and spreadsheets beside the chat.** Asked by the user on
     2026-12-16, after Claude desktop's: the sidebar the full height, then the chat, then the
     artifact in all the space left.
     - **Made with `save_artifact`**: a title, a format (`html`, `markdown` or `csv`) and the
       content. With the id of one it is a new version. `get_artifact` lists the thread's, or gives
       one's latest content, so any agent can go on with one. `show_page` (decision 238) stays for
       small things inline, and its header opens the page beside the chat too.
     - **No table of its own.** A version is a `page` item with `artifact`, `version` and `format`
       on its payload, its content in the page store. `artifact.list` and `artifact.read` gather
       them per thread (`server/src/artifacts.ts`). A rolled-back turn's versions are left out and
       their numbers are not given again.
     - **The layout** (`web/src/board/ArtifactView.tsx`): while one is open the board steps aside,
       unchanged, and the fixed sidebar shows even where the board holds the projects. Tabs along
       the top, fill the window, a line to drag, and × to bring the board back, as arranging or
       asking for a module does. Under 900 px the artifact takes the chat's place. What is open is
       this client's and is not kept over a reload; the chat's width is.
     - A new artifact opens by itself in the thread on screen. A later version shows only where the
       artifact is open, so one the user closed stays closed.
     - **Documents** are drawn by the replies' Markdown. **Spreadsheets** are CSV, several sheets
       split by `=== Name ===` lines, with formulas worked out in `web/src/board/sheet.ts`: a parser
       of our own with 25 functions, never script. Only the rows in view are drawn.
     - Reading only: a change is asked of the agent. Copy and Download give the source (`.html`,
       `.md`, `.csv`).
     - Claude's own artifacts on claude.ai are not used: Claude Code leaves them off in apps built
       on its SDK. Showing those here is set aside.
     - The text injected into agents went from 2 KB to 3 KB for the two tools, and the web
       client's budgets to 285, 450 and 17 KB (`notes/budgets.md`).

361. **A `/` that starts a message lists the skills.** Asked by the user on 2026-12-16, after Claude
     Code's own menu.
     - The menu is the one `@` opens for files (decision 210): type to filter, arrows, Enter or Tab
       to pick, Escape to close. A pick writes `/skills:<name> `, which Claude Code runs as that
       skill, and what follows is what to do with it. The palette has "Use a skill in the message".
     - `skills.list` reads the skills' headers from disk (`listSkills` in `server/src/skills.ts`)
       each time the menu opens, so it works before a thread's first message. A skill added while a
       session runs is listed at once but runs from the next session (decision 343). Those marked
       `user-invocable: false` are left out.
     - Only in threads on a Claude account: the others do not get these skills.
     - Left out: Claude Code's own commands (`/compact`, `/code-review`), which can still be typed,
       and the menu's model and permission rows, which the message box already has as buttons.

362. **A tool call being written is activity, a no-response notice is taken back, and agents
     narrate less.** Asked by the user on 2026-12-16, after a thread showed "No response from the
     agent for a while" between steps of a run that was working.
     - Claude streams a tool call's input as it writes it, and the adapter dropped that stream, so
       a long file or command passed the watchdog's 90 s of silence (decision 53). Stream deltas
       with nothing to show (tool input, thinking kept from view) are now an `activity` adapter
       event: the batch committer hands it to the watchdog and nothing is stored or sent to
       clients. A `ping` does not count: it says the connection is up, not that the model works.
       That this caused the notice in that thread is likely, not proven.
     - When a reported run shows progress or ends, `run.responding` marks the notice `cleared` (its
       payload, through `item.updated`) and the timeline leaves it out, with its Force stop. If
       the run goes silent again in the same attempt it gets a new notice; before, one per attempt
       was all it could have. The user's own steer is not progress until the agent reads it.
     - The "Stop was not acknowledged" notice is unchanged. Notices from before this stay.
     - The text injected into agents asks them to write only when a major part starts, the plan
       changes or something slow begins. Text between tool calls splits their fold (decision 347),
       so this makes fewer, longer groups. It is a request: the user's CLAUDE.md can ask otherwise.

363. **The Settled shelf can be emptied at once.** Asked by the user on 2026-12-16, with 80
     settled threads on the shelf and only a one-at-a-time delete.
     - A bin at the right of the shelf's header (shown on hover or focus, admin devices only) and
       the palette action "Delete all settled threads" (`threads.deleteSettled`) delete every
       settled thread. One confirmation covers them all, and a second asks whether to remove
       their worktrees and folders too.
     - The client sends one `thread.delete` per thread; no new command. A worktree with
       uncommitted changes is kept rather than asking per thread: its thread is deleted without
       removing it. Failures are counted in one alert at the end.
     - Search narrows what the sidebar lists, not what this deletes: it always takes the whole
       shelf, and the confirmation gives the count.

364. **Settled threads can also be cleared, which keeps them.** Asked by the user on 2026-12-16,
     beside decision 363: they may never need a settled thread again, but want to clean the
     shelf without losing them.
     - A new command, `thread.archive` (scope `run`), archives one thread with the
       `thread.archived` event that removing a project already used. The thread leaves every
       list; its messages, items and checkpoints stay in the database, and nothing on disk is
       touched. Its terminals end, as a deleted thread's do. A thread with a running or queued
       turn is refused (`thread_busy`); archiving an archived thread adds nothing.
     - The Settled shelf's header has an eraser, "Clear all settled threads"
       (`threads.clearSettled`), beside decision 363's bin. One confirmation; threads that cannot
       be cleared are counted in one alert.
     - There is no way back in the app yet: the Archive settings page is still listed as coming.
       The data is there for it.

365. **The MCP module has no switches.** Asked by the user on 2026-12-17: the module does not
     need a toggle, MCP should always be on. The switch on each connector's and local server's
     row (decision 310) is gone; the module only shows the servers, their state and their calls.
     Turning a connector or local server off stays in the account's settings (Connectors and
     local MCP lists, decisions 272 and 280), so one turned off there still shows dimmed here.

366. **The To-do module shows any Markdown checklist, and can hide what is done.** Asked by the
     user on 2026-12-17: a project now has a roadmap and a plan beside its `TODO.md`, and they
     want to switch between them and see a short list to focus on. One file for everything was
     weighed and left: it puts far-off work beside today's and every agent reads all of it.
     - **A checklist is a Markdown file with a box.** `todo.read` lists the `.md` files at the
       top of the folder or under `docs/` (git's view, so ignored files are left out) that have
       at least one `- [ ]` or `- [x]` line. Every `.md` was weighed and left: a project has
       hundreds, most with no boxes. `todo.files` lists every Markdown file for "Open another
       file…", a field with those paths offered; a file opened that way is listed while shown,
       and for good once it has a box.
     - `todo.read`, `todo.add` and `todo.setDone` take an optional `file`, a path in the
       folder. It must end in `.md` or `.markdown`, have no `..` or `.git` part and resolve
       inside the folder; a missing one is `not_found`. Without it, `TODO.md` as before. The
       edits are still only adding an item and ticking a box, with `files-write`, which
       `files.write` already grants for any file, so no new power.
     - The picker sits at the left of the module's bar. The choice is kept per project on the
       device (`todoPrefs.ts`, localStorage), not on the board: the board is shared by every
       project, and each has its own files. A choice whose file is gone (another worktree, or
       deleted) falls back to `TODO.md`.
     - **Hide done** (the checklist button, `todo.hideDone`) hides ticked items and anything
       nested under them; a section left empty goes. It is one setting for the device.

367. **The desktop app keeps its server's port.** Without remote access the shell started the
     server on port 0, so every launch got a new `http://127.0.0.1:<port>` origin, and with it
     empty browser storage: folded projects, the rail, hidden sides and every other choice kept
     per device came back reset after a restart. The shell now remembers the port in
     `shell.json` (`port`) and asks for it again (`desktop/src/port.ts`); only when it is taken
     does it take a new one, and remembers that. Remote access still uses 4319, and the smoke run
     still takes any port. Choices stored under the older random origins are not carried over.

368. **Themes set more than colors, can be edited in the app, and Cyber is built in.** Asked by
     the user ("a lot of flexibility", then "implement it and make a new cyber theme").
     - **Extra colors.** Beside the sixteen base tokens a theme may set 32 more
       (`THEME_EXTRA_TOKENS` in the contracts): sidebar, top bar, composer, board canvas,
       selection, code background, seven syntax roles, diff added and removed, info, and the
       terminal's sixteen ANSI colors. One left out is mixed in `styles.css` from the base tokens,
       exactly as the app drew it before, so every existing theme looks the same. The terminal's
       colors have no defaults: xterm keeps its own.
     - **Style.** `ThemeView.style` (optional): interface and code font stacks, a corner radius
       (0–24 px; controls take 4 px less), density (Tailwind's `--spacing`: compact, normal,
       roomy) and the board canvas (plain, dots or a grid). A font stack is held to names,
       quotes, commas and spaces. Per-device type that overrides the theme's is a TODO.
     - **Hooks for CSS.** `data-cf` attributes name the regions a theme's CSS may aim at:
       `topbar`, `brand`, `sidebar`, `main`, `tile`, `composer`. They are the stable surface;
       class names are not.
     - **Built-in ids.** `BUILTIN_THEME_IDS` (system, light, dark, cyber) cannot be installed over;
       a built-in theme always wins its id.
     - **Editor** (`components/settings/ThemeEditor.tsx`, Appearance › New theme, Edit,
       Duplicate, Export): each mode's colors in four groups, the style fields and the CSS; every
       change shows on the page through the preview drafts, and Save installs and selects it.
       Export writes CodeForge's own file, which Import reads back with its style and CSS.
     - **Import** maps more of a VS Code theme: the sidebar, title bar, input, selection, diff and
       terminal colors, and the syntax roles from `tokenColors` (a color under 3:1 on the card is
       left to the stylesheet).
     - **Agents.** `set_theme` also takes a whole theme as JSON: the server installs it (its id from
       its name; a built-in name gets `-custom`) and the thread shows the usual Apply button, so
       applying stays the user's click (decision 159). `set_theme help` returns the format, kept
       out of the tool list, which grew 71 B to 2,995 B. Pages and modules get the extra tokens.
     - **Cyber** (`theme/builtin.ts`): dark only; near-black surfaces, cyan accent, magenta focus,
       neon green and yellow, a grid canvas, 4 px corners, glowing edges on the sidebar, a focused
       tile and the composer, an uppercase brand and a faint scanline sheen. Its fonts (Rajdhani,
       JetBrains Mono) are used where installed and fall back to the system's; the app's CSP keeps
       fonts to its own origin. It meets the same contrast ratios as Light and Dark.
     - **Budgets.** Entry script raised to 290 KB and app scripts to 460 KB (`notes/budgets.md`).
     - **Left out:** per-project themes, background images and per-device type (TODO); install
       from GitHub stays as it was.

369. **Other apps install CodeForge themes: a themes folder, an MCP server, and Claude Desktop in
     one click.** Asked by the user: Claude Desktop, T3 Code and other apps should be able to make
     a theme and install it, not only agents in CodeForge's own threads (decision 368).
     - **The themes folder**, `<data folder>/themes` (`server/src/themeFolder.ts`). The server
       reads every `.json` in it at start and whenever the folder changes (a quarter-second
       after the last write), and installs a file whose theme differs from the installed one of
       its id. A file that cannot be read gets `<file>.problem.txt` beside it saying why, removed
       once it is right. The server keeps a `README.md` there with the format. Deleting a file
       leaves its theme installed. Any agent that can write a file can install a theme this way.
     - **The themes MCP server**, `codeforge-server mcp` (`server/src/themeMcp.ts`), on stdin and
       stdout: `theme_format`, `install_theme` (written into the themes folder, so it works with
       or without the server running) and `list_themes` (read-only from the database). It needs
       no sign-in. In the desktop app the command is Electron's executable run as Node with the
       bundled server, as the shell runs it.
     - **Appearance › Themes from other apps** (admins): the folder's path to copy, Connect for
       Claude Desktop, which adds `codeforge-themes` to its `claude_desktop_config.json` and keeps
       every other setting (a file that is not valid JSON is left alone; `outdated` when it names
       another copy of CodeForge), and the MCP configuration as JSON to paste into T3 Code,
       Cursor or any other MCP client. Services `themes.connection` and
       `themes.connectClaudeDesktop`, admin scope.
     - All three paths go through one parser (`server/src/themeFile.ts`), shared with
       `set_theme`. They install only; choosing a theme stays each browser's own.

370. **More CSS hooks, and Cyberpunk as a theme made with them.** Asked by the user, from a
     mockup: red neon frames with cut corners, slanted red title tabs with hatch marks, a yellow
     italic brand and send button, a cyan message box. New `data-cf` hooks: `tile-head`,
     `tile-title`, `tab` (open one `aria-selected=true`), `thread` (open one
     `aria-current=page`), `composer-head`, `composer-bar`, `attach`, `send` and `user-message`, listed in the theme format
     (`server/src/themeGuide.ts`) and the editor's hint. Cyberpunk is not built in: it is an
     installed theme, kept as `docs/themes/cyberpunk.json` and installed through `set_theme`,
     to show what an installed theme can do. Its CSS also names the class names of builds before
     these hooks (`[data-tile-head]`, `.board-tile-title`, `.board-tab`), so it works there too.
     The message box's frame is drawn behind it, not cut out of it, so its menus still show.

371. **Themes carry their own fonts.** Asked by the user: a full theme needs its own type. A
     theme lists up to 12 `fonts`, each a family, a weight (one, or a variable font's range), a
     style, and a file kept in `<data folder>/theme-fonts`, named by the SHA-256 of its bytes and
     served from `/api/theme-fonts/<file>` like an account's image (decision 251). Only real WOFF2,
     WOFF, TTF and OTF files are kept, up to 2 MB each and 8 MB a theme; files no theme uses go
     when the server starts. The app writes an `@font-face` for each (`web/src/theme/fonts.ts`), so
     its content policy stays `font-src 'self'`: fonts from the internet still cannot load, which
     the user chose over Google Fonts by name (every device would contact Google). A theme file
     gives a font's bytes as `data` (base64), `path` (a file on the server's computer) or `file`
     (one beside it in the themes folder); `server/src/themeFile.ts` keeps them for the folder,
     `set_theme` and the MCP server alike. The editor uploads font files (`POST /api/theme-fonts`,
     admin), and Export puts the fonts in the file as base64 so it works on another computer;
     Import keeps them again. Theme files may now be 12 MB (VS Code files stay at 256 KB).

372. **A change of thread swaps the page in one step.** Reported by the user as a flash of the
     theme on every change of thread. The theme was not applied again: the thread page was
     replaced by "Loading…" until the next thread's snapshot came, and the main area, which draws
     itself differently when it holds a board, lost the board and the theme's frames for that
     moment. `ThreadPage` now keeps the open thread on screen (inert, `aria-busy`) until the next
     one has its thread or is known missing, then swaps. A thread slower than 800 ms (the
     connection is down) gets the loading page as before.

373. **Themes can carry a shader, and animate.** Asked by the user, who chose shader code over a
     node editor for now. A theme's `shader` is a GLSL ES 3.00 fragment shader in Shadertoy's form,
     `mainImage(out vec4 color, in vec2 coord)`, with `iTime`, `iTimeDelta`, `iFrame`,
     `iResolution`, `iMouse` and the theme's colors as `cfBg`, `cfCard`, `cfText`, `cfAccent`
     (`web/src/theme/shader.ts`), plus `opacity`, `speed` and `scale`. It is drawn in WebGL 2 on a
     canvas behind the sidebar and the board (`components/ThemeBackdrop.tsx`, `[data-cf=stage]`,
     `[data-cf=backdrop]`), at half the pixels by default and at most 30 frames a second, nothing
     while the page is hidden, one still frame when the system asks for less motion. A shader that
     does not compile, or a lost GPU context, stops it and says why in Appearance and the editor.
     Each device can turn theme shaders off (Settings › Appearance › Effects, the palette's "Theme
     shaders"). Shader code runs on the GPU only and reaches nothing in the page. Animations were
     already possible in a theme's CSS; the format now says so and asks for them to sit inside
     `prefers-reduced-motion: no-preference`. A node graph that writes the shader is left for later.
374. **Usage pricing is written anew, as price sheets.** Asked by the user. Decision 229 had
     built `server/src/usage/pricing.ts` after the earlier app's pricer, and it still followed that
     code closely under other names. It is now its own design: a model's prices are sheets keyed
     by speed and prompt size (`standard@0`, `fast@200000`…), and a request takes its speed's sheet
     at the largest size its prompt passes, then its speed's basic sheet, then the standard ones.
     A bare model name takes the makers' listings when there are any, otherwise the others, and
     only when they agree. `parseRateTable`/`RateTable` become `readPriceBook`/`PriceBook`. Checked
     against the old code on the real LiteLLM table: 10,000 random requests (every speed, bare
     names, `[1m]` variants, reported costs) priced exactly alike.

375. **Themes carry images, and more hooks; Voidwarden made from its mockup.** Asked by the user,
     who gave a mockup and the art for it and found the first Voidwarden "not really close": the
     custom CSS's 100 KB had forced the art down to small WebP copies and the frames into
     plainer shapes. A theme now lists up to 48 `images`, each a name (`[a-z][a-z0-9-]*`) and its
     bytes as a font's are given (`data`, `path`, or `file` beside it in the themes folder). They
     are kept in `<data folder>/theme-images`, named by their SHA-256, served from
     `/api/theme-images/<file>`, and the theme's CSS reaches each as `var(--image-<name>)`, which
     the app sets on the root (`web/src/theme/fonts.ts`, `imageVars`). Only PNG, JPEG, GIF, WebP
     and AVIF, by their signature, up to 4 MB each and 16 MB a theme; no SVG, which can hold
     script. The font store became one store for both (`server/src/themeFonts.ts`). Theme files
     may now be 40 MB. The editor adds, names and removes images; Export carries them as base64
     and Import keeps them again; uploads (`POST /api/theme-images`) need admin, as fonts do.
     New hooks: `data-cf=search` (the sidebar's search), `project` (a project's row),
     `thread-icon`, `meter` and `meter-fill` (usage and context bars), and `data-module` on each
     tile, the kind of module it shows, so a theme can dress the chat differently from the rest.
     The theme format, which agents read through `set_theme help`, lists them and now asks an
     agent given a mockup to match it part by part, use the art given rather than a weaker copy
     in CSS, and compare the result. Voidwarden (`docs/themes/voidwarden.json`) uses all of it:
     the full-size crest over the top bar, the guardian over the projects list, the pack's
     frames, tabs, selected bar and icons, and an ivory and gold message-box frame drawn for it,
     with gems cut from the crest.

376. **Themes can animate what happens.** Asked by the user: a theme could only style where
     things are, not what they do, so it could not, say, play something when a message is sent,
     nor could its shader. `web/src/theme/events.ts` names seven events (`sent`, `replied`,
     `failed`, `asked`, `opened`, `fold`, `unfold`) and the open thread's state. An event puts
     its word in `data-cf-event` on the root and on the element it happened at (the message box,
     the chat tile, the tile folded), again from the start if it is there, so a CSS animation
     plays each time; the word comes off once the animations it started have run, at most ten
     seconds on, and an older word ending leaves a newer one alone. The state is
     `data-cf-state` on the root (`idle`, `running`, `needs-input`, `error`), each sidebar
     thread has `data-state`, and a folded tile `data-folded`. The shader gets the same:
     `cfEventAge[CF_SENT]` (seconds since; a million if never), `cfEventAt[…]` (where, in its
     pixels), `cfState` and `cfStateAge`. Only changes seen while the thread is open are events,
     not what was already so when it opened. Themes stay without script: this is the whole
     interface, and a held-still shader (less motion, speed 0) does not play them.

377. **A thread's icon names its agent for themes.** Asked by the user: Voidwarden gave sidebar
     threads its item sprites by their place in the list, so the same agent showed as a crystal
     on one row and a shield on the next. The thread icon now carries `data-provider`, the
     account's kind (`claude`, `codex`, `acp:<agent id>`; empty when the account is gone), so a
     theme draws each provider its own way. Voidwarden: the crystal is Claude, the shield Codex,
     the sword any ACP agent, the book the rest. The theme guide lists the attribute.

378. **Editing a sent message rewinds to before it.** Asked by the user, for a message sent to
     the wrong thread; it works as in Claude Code (Esc Esc, rewind) and the T3 Code fork (revert
     to a message, its text back in the composer). A pencil beside each of the user's messages
     (and "Edit my last message" in the palette) opens the rollback dialog in an edit mode: it
     rolls back to before that run, says how many runs leave the conversation, and on success
     puts the message's text in the message box to change and send again; attachments are not
     put back. Shown only while nothing runs or waits in the thread, on an account that can
     roll back its conversation. `checkpoint.rollback` gained `restoreFiles` (default true):
     false rewinds the conversation only, needs no checkpoint (so it works in "No project"
     threads and folders without git), skips the pending-capture and other-thread checks, and
     ends with `notice.conversationRewound`; the rollback job's checkpoint is then null. The
     dialog offers "Also put back the files these runs changed" (on) when a checkpoint has
     something to restore, and leaves the files otherwise.

379. **Themes carry particles.** Asked by the user, after Voidwarden's meters: CSS can only slide
     textures, not let particles be born, drift and die on their own, and a theme runs no script.
     A theme now lists up to eight emitters (`particles`, `ThemeEmitter` in the contracts): a CSS
     selector, how many particles to keep alive in each element it matches (at most 150, and at
     most 8 elements), where they are born (anywhere, or just outside a side), their direction,
     spread, speed, size, life, colors (the accent when left out), opacity, glow, twinkle and
     sway, or one of the theme's images drawn as each. `web/src/theme/particles.ts` draws them
     on one canvas over the app (`[data-cf=particles]`, under menus and dialogs, the pointer
     going through), clipped to each element so they follow it, looking for the elements again
     twice a second. A new element starts full, its particles at every age. The engine is a
     file of its own, 1.5 KB, loaded only when the shown theme has emitters; nothing is drawn
     when the system asks for less motion or the device turns theme effects off (the shaders'
     switch, now "shaders and particles"). The server refuses a particle image the theme does
     not carry; the editor has no fields for them yet and keeps a theme's own. Voidwarden's
     first emitter was a test, teal and gold motes drifting down the chat; it worked and
     was taken out again. The app scripts'
     ceiling goes from 460 to 465 KB (`notes/budgets.md`).

380. **Particles can live behind a theme's layers, in part of an element.** Asked by the user:
     energy behind Voidwarden's guardian, who is the sidebar's `::before`. Particles drawn over
     the page would cover him, so an emitter with `zIndex` draws on a canvas of its own inside
     each element it matches, at that z-index, under the theme's layers with a higher one (one
     canvas per element, removed with the element or when the theme stops). `region` keeps
     them to `[left, top, width, height]` pixels of the element, `feather` fades them out
     toward its edges (each feathered emitter drawn on a scratch layer first, so its fade
     leaves the others alone), and `blend: "add"` adds their light. An image particle keeps its
     own shape, `size` its width, now up to 400 px. Voidwarden: three wisps cut from the pack's
     teal energy, see-through where it was dark, drift up and out behind the guardian with
     motes rising among them, under his crest and above the sidebar's ground; and its send
     crystal rises and brightens when hovered and sinks and dims when pressed.

381. **An agent can start threads beside its own.** Asked by the user, after Claude's desktop app
     asked "here or in a new thread?" and made a thread for each task. `start_thread` (title,
     prompt) on CodeForge's agent tools sends an internal `thread.spawn`: a thread in the same
     project, on the same account, model and effort, in a worktree of its own (the project's
     folder when it is not a git repository) so threads started together do not edit one
     folder, never in a higher mode than the thread that started it, with the prompt sent as its
     first message; all or nothing, as a scheduled task's new thread is. The new thread keeps
     `parentThreadId` (migration 32), and the sidebar draws it indented under that thread while
     both are in play. A thread an agent started does not get the tool and cannot start more,
     and one thread may start at most five in ten minutes (`SPAWN_LIMIT`). The tool's
     description tells the agent to ask the user first. The text injected into agents goes to
     3,406 B against a ceiling raised to 3.5 KB (`notes/budgets.md`).

382. **A theme can show a picture of itself where themes are listed.** Asked by the user, who
     wanted to see what a theme looks like in place of its colour swatch. A theme file's
     `preview` names one of its images (the server refuses a name it does not carry, as it does
     for an image particle); Appearance's list and import dialog draw it at 72 × 45 px, and the
     theme picker at the swatch's size, falling back to the colours when there is none. An image
     rather than a field of its own, so it travels, installs and exports as the theme's other
     art does. A theme may now carry up to 64 images, not 48: Voidwarden's kit used all 48
     before its preview. Voidwarden and Leafy Meadow carry a 480 × 300 WebP screenshot each.
