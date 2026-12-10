# Connectors for Claude accounts — design

Date: 2026-12-09. Status: waiting for approval.

## Intent

A claude.ai account has connectors (Gmail, Notion, Slack, Figma and so on). The Claude CLI fetches
them itself when it is signed in with that account, so Claude threads in CodeForge already have
them (decision 43), but CodeForge shows nothing about them and cannot switch one off. The user
wants to use these connectors from CodeForge the way they do in Claude Desktop: see which ones an
account has, see their state, and turn off the ones they do not want agents to reach.

## Goals

- Each Claude account lists its connectors and each one's state.
- Each connector can be switched off and on per account, and all of them at once.
- A connector is on unless the user turned it off (the user's decision). A connector added later on
  claude.ai is on when it first appears.
- A switch applies to new sessions of the account and to sessions that are open.

## Not in this work

- Signing in to a connector, adding or removing one: that stays on claude.ai or in Claude Desktop.
  CodeForge only says a connector needs sign-in.
- Codex and ACP agents. The sign-in is held by Anthropic's CLI, so they cannot get connectors.
- Local MCP servers from other apps' configs (`unityMCP`, Blender, `godot`, Claude Desktop's
  extensions). That is the "Found in your agents" item in `TODO.md`, a later piece.
- Per-thread or per-project switches.
- Reading `~/.claude/settings.json`. CodeForge still loads none of the user's Claude settings
  (`settingSources: []`), so the deny list kept there does not carry over; the user sets it again
  here.

## What must not happen

- A connector the user switched off is reachable by an agent in a session started after the switch.
- The list or a switch makes a request to the internet from the server itself. Everything comes
  from the CLI's own session.
- Anything about a connector other than its name and state is stored or logged (no URLs, no tool
  lists, no tokens).

## Constraints

- Core stays pure; the new event needs a reducer and handling in `client-runtime/src/state.ts`.
- Storage is a new numbered migration.
- All text through `t()`, English and Spanish.
- The switch buttons register in the command registry.
- Web budget: app scripts are at 382.2 KB of 400 KB (decision 271). The list lives in the Accounts
  chunk, not the entry script.
- Fixtures already strip `mcp_servers` from recorded sessions; recorded fixtures must stay free of
  the user's connector names.

## Approaches

1. **Per-account list (chosen).** The account stores which connectors are off. Sessions start with
   those denied; open sessions are switched live. One place to manage, and every thread on the
   account behaves the same.
2. Per-thread switches. Most flexible, but set again in every thread, and nothing says what a new
   thread gets.
3. Mirror Claude Code's settings file. Nothing to build for the switch, but it breaks the rule
   that CodeForge loads none of the user's Claude settings implicitly, and still shows nothing.

The user chose 1, with connectors on unless turned off. I recommended off until turned on,
because in Full access mode an agent can call a connector without asking (send mail, post to
Slack); the user chose on. The account's section says this in one line.

## How it works

### What the SDK offers (version 0.3.337, read from its types)

- `Query.mcpServerStatus()`: every server in the session, each with `name`, `status`
  (`connected`, `failed`, `needs-auth`, `pending`, `disabled`) and `scope` / `source`
  (`claudeai` for connectors).
- `Query.toggleMcpServer(name, enabled)`: switches one server in a running session.
- Settings `deniedMcpServers: [{ serverName }]` and `disableClaudeAiConnectors: true`, which can be
  passed at session start (`Options.settings`) and live (`applyFlagSettings`).

### Data

- `InstanceView` gains two fields:
  - `connectors`: `{ name, status }[]`, default `[]`. What the account's last session reported.
    `name` is the CLI's own name (`claude.ai Gmail`); the UI drops the `claude.ai ` prefix.
  - `connectorsOff`: `{ all: boolean, names: string[] }`, default `{ all: false, names: [] }`.
    The user's choice. A name stays in the list even when the connector is not in `connectors`
    at the moment (it may come back).
- Migration: two JSON columns on `provider_instances`.

### Commands and events

- `instance.connectors` (server only, like `instance.catalog`): the adapter's report. Event
  `instance.connectorsChanged`. Emits nothing when the list is the same as the stored one.
- `instance.setConnectors` (client, admin): `{ instanceId, all?, off?: { name, off } }`. Event
  `instance.connectorsOffChanged`. Refused for accounts that are not Claude.

### Claude adapter

- The session host gains `reportConnectors(list)` and the session's open options gain
  `connectorsOff`.
- At session start, `connectorsOff` becomes `settings: { disableClaudeAiConnectors }` when `all`,
  otherwise `settings: { deniedMcpServers: names.map(serverName) }`.
- Once the session is up, the adapter calls `mcpServerStatus()`, keeps the entries whose source or
  scope is `claudeai`, and reports name and status. It reports again after a turn when the list
  changed (a connector finished connecting or lost its sign-in). A failure to read the list is
  logged and reports nothing; it never fails the session.
- The session gains `setConnectors(connectorsOff)`: for each change it calls `toggleMcpServer`;
  for `all` it applies `disableClaudeAiConnectors` through `applyFlagSettings`. If the live switch
  is refused, the session is unchanged and the server sends a notice that the change applies from
  the next session.
- Side calls (titles, commit messages) keep `strictMcpConfig: true` with no servers, as now.

### Server

- `providers.ts` wires `reportConnectors` to `instance.connectors`, and passes the account's
  `connectorsOff` when it opens a session.
- When `instance.connectorsOffChanged` is applied, the session manager calls `setConnectors` on
  every open session of that account.

### Web

In the account dialog (`settings/AccountDialog.tsx`), for Claude accounts only:

```
Connectors                                   [ Turn all off ]
Agents on this account can use these without asking in Full access mode.

  Gmail              Connected        (on)
  Notion             Connected        (on)
  Slack              Needs sign-in    (on)    Sign in on claude.ai
  ClickUp            Off              (off)
```

- Empty state, before the account has run a session: "Connectors show here after this account's
  first thread."
- With all off: the rows stay listed, dimmed, and the button reads "Turn all on".
- States shown: Connected, Needs sign-in, Connecting, Failed, Off. "Off" is the user's switch and
  wins over the reported state.
- A connector in `connectorsOff.names` that the last session did not report is listed as Off, so
  it can be turned back on.
- Commands in the registry: "Turn all connectors off / on" for the account in view.

## To confirm first (a short spike, before the plan's other steps)

1. A deny by `serverName` passed at session start stops a `claudeai` connector, and
   `disableClaudeAiConnectors` stops all of them.
2. `mcpServerStatus()` answers before the first turn, and which of `scope` and `source` the
   installed CLI fills in.
3. `toggleMcpServer` works on a `claudeai` connector in a running session.

If 1 fails for names, the fallback is `toggleMcpServer(name, false)` right after the list arrives
and before the first turn is sent. If 3 fails, a switch applies from the next session only and the
notice says so.

## Left to the builder

- Names of the reducer, columns and i18n keys.
- Whether the adapter re-reads the list after every turn or only when the CLI signals a change.
- Layout details of the rows, following the account dialog's existing sections.

## Records to add when built

- `notes/decisions.md`: the decision, the spike's findings, that decision 43's per-account setting
  is this.
- `docs/rules-checklist.md`: off connector not reachable in a new session; report stores only name
  and status; non-Claude accounts refuse the command.
- `docs/security-checklist.md`: connectors are on by default and callable without asking in Full
  access mode, by the user's choice; the switch is admin-only.
- `TODO.md`: add and tick "Connectors" under Tools; the two existing items stay open.
