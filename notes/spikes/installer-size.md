# Spike: Windows installer size

**Status:** done, 2026-12-05. Built on Windows 11 x64 with electron-builder 26.18.0, Electron
45.6.1 and an NSIS one-click per-user installer, unsigned.

## What was built

A hello-world Electron main process that:

1. spawns the **real CodeForge server**, bundled by esbuild 0.28 into a single 451 KB ESM file
   (`--bundle --platform=node --target=node24 --minify`, `__CODEFORGE_BUILD_KIND__="installed"`), as a
   child process on **Electron's own Node** (`process.execPath` with `ELECTRON_RUN_AS_NODE=1`),
   and runs its `version` command;
2. loads the ConPTY native module from `resources/pty/` (the `@lydell/node-pty` win32-x64 files);
3. shows the result in a sandboxed window, or prints it and quits with `--smoke`.

Settings: `asar: true`, `electronLanguages: ["en-US"]`, `.pdb` files filtered out.

## Numbers

| Build                                                      | Installer    | Unpacked     | Files  |
| ---------------------------------------------------------- | ------------ | ------------ | ------ |
| First build: default compression, PDBs included by mistake | 114.9 MB     | 337.2 MB     | 26     |
| **Final: maximum compression, no PDBs**                    | **113.6 MB** | **326.6 MB** | **24** |

- File count is well under the 80-file budget. Dropping every locale but `en-US` is what keeps it
  low: Electron ships 55 locale files.
- `electron.exe` alone is 250.8 MB of the 326.6 MB. Everything CodeForge adds (server bundle,
  PTY, app.asar) is about 2 MB. Maximum compression saves only 1.3 MB over the default.
- Smoke test of the unpacked app: server exit 0 in about 85 ms, reporting `installed build` and
  `node v24.23.0`. The native PTY module loads.

## Budget proposal (enforce in CI from M6, measure from M1)

| Metric (Windows x64) | Budget               |
| -------------------- | -------------------- |
| Installer            | 130 MB               |
| Unpacked             | 360 MB               |
| Files                | 60 (spec ceiling 80) |

These leave room for the web bundle, fonts and icons, not for another runtime.

## Consequences

- **Do not bundle the Claude Code CLI.** `@anthropic-ai/claude-agent-sdk` pulls in a 381 MB
  native `claude.exe` per platform as an optional dependency (see
  [claude-agent-sdk.md](claude-agent-sdk.md)), which would more than double the app. Install the
  SDK without its optional CLI binary and point it at the user's installed `claude` with
  `pathToClaudeCodeExecutable`. That matches "bring your own subscription". The same applies to
  Codex: use the user's `codex`.
- **No separate Node runtime.** The server runs on Electron's Node, which also has `node:sqlite`
  (see [sqlite.md](sqlite.md)). So the server's minimum Node in production is Electron's (24.23
  today).
- Not measured yet: a signed build and the auto-update blockmap overhead. macOS arm64 and Linux
  x64 were measured on 2026-12-05 (notes/budgets.md).
