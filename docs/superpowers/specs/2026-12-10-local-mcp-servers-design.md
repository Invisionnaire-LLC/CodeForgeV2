# Local MCP servers for Claude accounts — design

Date: 2026-12-10. Follows the connectors work (decision 272).

## Why

CodeForge's Claude sessions see only CodeForge's own tool server and the account's claude.ai
connectors. The MCP servers set up on this machine for the Claude desktop app (Unity, a local
SciAlign) and for Claude Code (Godot, Family Frame, SciAlign) are invisible to them, so an agent
working on a Unity project in CodeForge cannot reach the Unity editor. The user wants CodeForge to
use the servers they already set up, where they already set them up, without keeping a third list.

## Goals

- CodeForge reads the MCP servers from both files, on the machine its server runs on:
  - Claude Code: the top-level `mcpServers` of `~/.claude.json` (user scope).
  - Claude desktop: `mcpServers` of `claude_desktop_config.json` (macOS
    `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux `~/.config/Claude/`).
- Each Claude account lists them with a switch per server. **A server is off until turned on**
  (the user's choice: local servers start a program in every session).
- New sessions start with the account's on servers. Switching one reaches open sessions at once.
- The account dialog shows each server's state (connected, failed, needs sign-in, off).

## Non-goals

- Writing or editing either file. CodeForge only reads them.
- Project-level servers (`projects.*.mcpServers` in `~/.claude.json`, a repository's `.mcp.json`).
- Codex and ACP accounts. Other apps' files (Cursor, VS Code).
- Per-thread switches.

## Anti-goals

- A secret (an `env` value, a header) reaching the browser, the event log or a log line.
- A session failing to start because a file is missing or broken.

## Approaches

1. **Read both files on the server and pass the on servers to the SDK's `mcpServers` (chosen).**
   The full configuration stays in server memory; clients see only names, source, local/remote and
   state. Live switching uses the SDK's `setMcpServers`.
2. Turn on `settingSources: ["user"]`. Loads all of the user's Claude Code settings, not only its
   servers, and never reads the desktop app's file. Rejected.
3. Import the servers into CodeForge's database. A copy goes stale when the user edits a file, and
   it stores secrets. Rejected.

## Design

- **Reading.** A server-side reader parses both files, keeps `stdio`, `http` and `sse` entries, and
  drops anything malformed. A missing or unparsable file gives an empty list and one warning that
  names the file, never its contents. Files are read at server start and again at each Claude session
  start, so an edit shows up with the next thread.
- **Names.** Claude Code's names are kept. A desktop server whose name is already taken gets
  `_desktop` added (`scialign` → `scialign_desktop`); a name equal to CodeForge's own tool server's
  is dropped.
- **What clients see.** Each Claude account's view gains `localMcp: {name, source: "claude-code" |
  "claude-desktop", transport: "local" | "remote", status?}[]` and `localMcpOn: string[]` (empty by
  default). No command, argument, URL, env or header leaves the server.
- **Switching.** A new admin command, `instance.setLocalMcp {instanceId, name, on}`, like
  `instance.setConnectors`. Refused for non-Claude accounts.
- **Sessions.** At start, the adapter adds the on servers' full configurations to `mcpServers`
  beside CodeForge's own. Their tools ask for permission like any other tool. A switch on an open
  session calls `setMcpServers` with CodeForge's server plus the on ones, queued per session as the
  connector switches are. Status comes from the same `mcpServerStatus` reads the connector watcher
  already makes.
- **UI.** The account dialog gets a section under Connectors: "MCP servers on this computer", one
  row per server with its name, a chip for its source (Claude Code / Claude desktop), local or remote,
  its state and a switch. Empty text when neither file has any. The MCP module (decision 275) lists
  the thread's on servers too.
- **Security.** Turning on a local server runs a program on the server's machine, so the switch is
  admin-only; a row for `docs/security-checklist.md`. Secrets stay in server memory only.

## Left to the builder

- Where exactly the reader lives and how it is injected for tests.
- Exact i18n wording (en and es).
- Whether status for a server reads `pending` until the first status read returns.
