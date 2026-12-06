# Spike: PTY library under Electron on Windows

**Status:** done, 2026-12-05. Windows 11 x64, Electron 45.6.1 (Node 24.23.0) under
`ELECTRON_RUN_AS_NODE=1`, and plain Node 26.14.

## Candidates

|                    | `node-pty` 1.1.0 (Microsoft)                                                      | `@lydell/node-pty` 1.2.0-beta.18                                 |
| ------------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Prebuilt binaries  | win32 x64/arm64 and darwin, all in one package                                    | Per-platform optional packages: win32, darwin, linux × x64/arm64 |
| Linux              | No prebuild; needs node-gyp and a toolchain at install                            | Prebuilt                                                         |
| Install scripts    | Yes (`prebuild.js \|\| node-gyp rebuild`); pnpm and npm block them until approved | None                                                             |
| On disk            | 64 MB (both archs, winpty, a third_party copy of ConPTY)                          | 12 MB for win32-x64 (ConPTY only)                                |
| Backend on Windows | ConPTY, with winpty fallback                                                      | ConPTY only (Windows 10 1809+)                                   |
| Native ABI         | N-API (no rebuild per Electron version)                                           | N-API                                                            |

## Results (the same for both libraries, Electron and Node)

- Spawning PowerShell, writing a command and reading its output works. The first output arrives
  after about 1 s, which is mostly PowerShell's own startup.
- Non-ASCII output (`é`, `中`) round-trips intact.
- `resize(132, 40)` takes effect: the shell reports a width of 132.
- `kill()` ends the shell with `0xC000013A` (console Ctrl+C exit) and also ends a grandchild
  (`ping`) started inside it, so closing the pseudo-console takes the console's process tree
  with it.
- `node-pty` 1.1.0 prints `Error: AttachConsole failed` to stderr on every kill. It comes from the
  helper script it forks to list console processes. It is harmless here (the tree still died) but
  noisy, and the helper is a separate JS file that must ship unbundled and unpacked.
- In the packaged spike app, `conpty.node` loads from `resources/pty/`, outside the asar archive.

## Choice

**`@lydell/node-pty`**, with `node-pty` as the drop-in fallback (same API). Reasons: prebuilt
for every target including Linux, no install scripts (pnpm installs it without approvals), only
the target architecture's binaries reach the installer (spec 11), and no stderr noise on kill.
The risks are a beta version number and a single maintainer. Pin the exact version, and revisit if
`node-pty` gains per-platform prebuilds.

## Packaging notes

- Windows ships 4 files: `conpty.node`, `conpty_console_list.node`, `conpty/conpty.dll` and
  `conpty/OpenConsole.exe`. Exclude the `.pdb` files (10.6 MB) the package also contains.
- Native files go in `extraResources` (or `asarUnpack`), never inside the asar archive.
- Only the server child loads the PTY module (spec 11, process isolation). The Electron main
  process never imports it.
