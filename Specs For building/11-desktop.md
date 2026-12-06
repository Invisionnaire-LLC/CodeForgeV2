# 11 — Desktop

## Shell responsibilities

Window management (remember size/position, per-OS title bar and controls with correct insets),
menus, tray/dock badge, notifications (asks, run finished, errors; click opens the thread),
single-instance lock (second launch focuses the first and passes deep links), deep link protocol
handler (`codeforge://`), file drag-in, "open in editor", secure storage for secrets, auto-update,
and opening the user's browser for sign-in links.

## Server supervision

- The shell spawns the bundled server as a child process (not inside the Electron main process),
  passing the data directory and a bootstrap token through a private channel.
- Wait for a readiness signal, show a splash/progress, and a clear error screen with a "view logs"
  and "restart server" action if startup fails.
- Restart on crash with capped backoff; surface repeated crashes. On quit, ask the server to shut
  down gracefully (settle runs as interrupted, close sessions), then force after a timeout. Kill
  only the handle that was spawned.
- The renderer talks to the server exactly as a remote browser would (same protocol); the shell
  only provides the bootstrap target and token.
- Optional "host mode": the desktop app keeps its server reachable for paired remote clients
  while running; off by default; the setting explains exposure.

## Process isolation

Native modules and anything that can crash or stall (PTY library, window capture, accessibility
helpers, file watchers if native) never load on the main process startup path. Run them in the
server child or in isolated helper processes with deadlines. Measure cold-start time and keep a
budget.

## Security

Context isolation on, node integration off in renderers, a minimal preload exposing a small typed
API (validated on both sides), a strict content security policy, navigation restricted to the
app's own origin, external links opened in the system browser, permission requests denied by
default and granted per-feature.

## Updates

- Signed update feed per platform and channel (stable, beta). Check on launch and periodically;
  download in the background; install on quit or on user action; show release notes.
- Before applying an update that includes a database migration, the server takes a backup (see 06).
- Server and client protocol versions are checked at connect (08); a desktop update replaces both
  together so skew only occurs with remote environments.

## Packaging

- Targets: Windows (NSIS installer, x64 and arm64), macOS (dmg, x64 and arm64, notarized), Linux
  (AppImage).
- **Payload budget:** set a maximum installer size, a maximum unpacked size and a **maximum file
  count** per platform early, and fail the build when exceeded. Starting numbers for Windows: at
  most **80 files** in the unpacked app folder (counted recursively; a hello-world build should be
  well under 60). The file count matters as much as bytes: per-file overhead in the installer
  toolchain is what breaks Windows builds made on Windows. Measure identically on CI and on a
  developer's Windows machine; exclude only build caches that a release build never ships, and
  document each exclusion. Windows installers have a hard compressed-size limit
  in some toolchains; measure on Windows from milestone 1, not at the end. Strip dev
  dependencies, unused locales, source maps, native-module build artifacts (install-time helper
  binaries, prebuilds for other architectures, duplicate copies of helper executables); bundle the server
  to a single file where possible; ship only the native binaries for the target arch.
- Code signing for Windows and macOS; certificates and secrets only in CI secret storage.
- A smoke test installs the built artifact in a clean environment, launches it, creates a project
  with the replay provider, runs a thread and quits cleanly.

## Process traps

- **Login-shell PATH:** apps launched from a GUI do not inherit the user's shell PATH, so provider
  CLIs are "not found". Probe the login shell once with a timeout, cache the last working result,
  never let a fallback overwrite a good cached value, and never cache "not found".
- **Archive files:** a server running on Electron's bundled Node may treat `.asar` files as
  directories, which breaks deleting worktrees that contain them. Disable that behavior in the
  server process.
- The server child exits when the shell's pipe to it closes, so it never outlives the app.
- A renderer that keeps crashing is reloaded with backoff, then shows an error screen.
- If the OS secure-storage key is lost, the app falls back to re-pairing or re-login, never to a
  broken start.
- Native modules are checked for the target architecture at packaging time; a mismatch fails the
  build.
- Logs are written asynchronously with rotation; synchronous appends stall the event loop on slow
  disks.

## Platform notes

- **Windows:** long path support; `.cmd`/`.bat` shims for CLIs must be launched through a shell
  with safe argument quoting, because Node refuses to spawn them directly; match executable
  extensions and names case-insensitively but keep the on-disk casing; discover commands off the
  event loop; hide console windows for child processes; fall back from the native realpath on
  network and FUSE drives; compare project paths case-insensitively to prevent duplicates; kill
  process trees, not single processes. WSL workspaces (translate paths; run git/agents inside WSL
  when the project lives there), ConPTY for terminals, per-user install by default.
- **macOS:** hardened runtime entitlements as needed, notarization, keychain for secrets.
- **Linux:** secret storage fallback when no keyring exists, tray differences, sandbox flags.
