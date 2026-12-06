# M0 spikes

All done 2026-12-05.

| Spike                                  | Result                                                                    | Notes                                      |
| -------------------------------------- | ------------------------------------------------------------------------- | ------------------------------------------ |
| SQLite choice under Electron           | `node:sqlite` works under Electron 45 (Node 24.23) with no warning        | [sqlite.md](sqlite.md)                     |
| PTY library under Electron on Windows  | `@lydell/node-pty` chosen; ConPTY, resize, Unicode and tree kill verified | [pty.md](pty.md)                           |
| Claude Agent SDK read-through          | Direction mostly holds; 12 mismatches recorded                            | [claude-agent-sdk.md](claude-agent-sdk.md) |
| Codex app-server protocol read-through | Direction mostly holds; no rollback, wider approvals                      | [codex-app-server.md](codex-app-server.md) |
| Windows installer size                 | **113.6 MB installer, 326.6 MB unpacked, 24 files**                       | [installer-size.md](installer-size.md)     |
