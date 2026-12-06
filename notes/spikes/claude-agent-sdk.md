# Spike: Claude Agent SDK read-through

**Date:** 2026-12-05. **Checked:** `@anthropic-ai/claude-agent-sdk` 0.3.337 (bundles Claude Code
2.1.337), local CLI 2.1.337, Windows 11 x64. **Status:** docs pass done; live items in Open questions.

**Sources:** `sdk.d.ts` / `sdk-tools.d.ts` of the package (installed in a scratch folder, not the
repo); code.claude.com/docs/en/agent-sdk/ pages `streaming-vs-single-mode`, `streaming-output`,
`permissions`, `user-input`, `sessions`, `file-checkpointing`, `subagents`, `cost-tracking`;
`claude --help`, `claude auth --help`. No session was run, no login/logout, user config untouched.
Confidence: **High** = types and docs agree; **Medium** = one source or inferred; **Low** = guess.

## 1. Streaming input

- `query({ prompt, options })` takes `prompt: string | AsyncIterable<SDKUserMessage>`. An async
  generator fed by our own queue is the documented chat pattern. The CLI process stays alive while
  the iterable is open; each turn ends with one `result` message. With a string prompt the process
  exits after the turn. **High.**
- Messages pushed mid-turn fold into the running turn after the current tool calls
  (`SDKUserMessage.priority`: now/next/later). Set our own `uuid` per message; replies and results
  echo it in `user_message_uuid(s)`. An error result on the _last_ turn makes the iterator throw.
  `Query.streamInput()` also exists. **High.**

## 2. Partial messages

- `includePartialMessages: true` → `{ type: 'stream_event', event: BetaRawMessageStreamEvent,
  parent_tool_use_id, uuid, session_id }`. Text: `event.type === 'content_block_delta'` with
  `event.delta.type === 'text_delta'` (`delta.text`); tool input: `input_json_delta`. Full
  `assistant` messages still arrive, one per content block (may share `message.id`). **High.**
- Main thread only: subagent token deltas are never streamed. A cut stream still ends with
  `message_stop` (CLI ≥ 2.1.290). **High.**

## 3. Permission modes

- `'default' | 'acceptEdits' | 'bypassPermissions' | 'plan' | 'dontAsk' | 'auto'` (`PermissionMode`).
- Mapping: supervised → `default`; auto-edit → `acceptEdits`; full-access → `bypassPermissions`
  (requires `allowDangerouslySkipPermissions: true`); plan → `plan`. `auto` (classifier) and
  `dontAsk` (deny instead of ask) have no CodeForge equivalent. **High.**
- `acceptEdits` also auto-approves mkdir/touch/rm/rmdir/mv/cp/sed inside the working dirs.
  `bypassPermissions` still sends AskUserQuestion, ask rules and critical-path `rm` to the callback.
- Mid-session: `Query.setPermissionMode()` (streaming only) resolves to the mode actually in effect
  (record that) and rejects refused modes. Moving to bypass later needs the flag from the start. A
  model switch can drop `auto` to `default` (reported by a `status` message). **High.**
- Default when omitted: types say settings `defaultMode`, else `auto` where available; the docs say
  `default` since CLI 2.1.302. They disagree; always pass the mode. **Medium.**

## 4. Permission callback and questions

- `canUseTool(toolName, input, opts) => Promise<PermissionResult | null>`. `opts`: `signal`,
  `suggestions?: PermissionUpdate[]`, `toolUseID`, `requestId`, `agentID?` (subagent), `blockedPath?`,
  `decisionReason?`, `title?`, `displayName?`, `description?`, `defaultToNo?`,
  `suppressAlwaysAllowRule?`, `mcpServer?`, `matchedAskRule?`. **High.**
- Returns `{behavior:'allow', updatedInput?, updatedPermissions?, decisionClassification?}` or
  `{behavior:'deny', message, interrupt?}`. `null` means "answered out of band"; returning it by
  accident blocks the tool forever. The callback may wait indefinitely. **High.**
- **No option ids.** "Always allow" = echo chosen `suggestions` as `updatedPermissions`; each has a
  `destination` (session | localSettings | projectSettings | userSettings | cliArg). Only
  `session` avoids writing the user's files. **High.**
- Questions: `AskUserQuestion` arrives through the same callback. Input `questions[]` (1-4; each
  `question`, `header`, `multiSelect`, 2-4 `options {label, description, preview?}`). Answer with
  allow + `updatedInput: { questions, answers: { [questionText]: label | "a, b" | free text } }`
  (optional `annotations`, `response`). "Other" is ours to render; decline = deny. Not available in
  subagents. MCP elicitations use `onElicitation`; CLI dialogs use `onUserDialog`. **High.**

## 5. Query control methods (streaming input only)

`interrupt()` (turn ends `error_during_execution`; receipt lists `still_queued`), `setPermissionMode`,
`setModel`, `applyFlagSettings` (effort etc.), `initializationResult`, `reinitialize`,
`supportedCommands/Models/Agents`, `mcpServerStatus`, `setMcpServers`, `reconnectMcpServer`,
`toggleMcpServer`, `getContextUsage`, `accountInfo`, `rewindFiles`, `stopTask`, `backgroundTasks`,
`reloadPlugins/Skills/OutputStyles`, `readFile`, `streamInput`, `close()`. The usage method is
explicitly experimental. **High.**

## 6. Resume, fork, history, rewind

- Options: `resume`, `continue`, `forkSession`, `sessionId` (our own UUID for a new session),
  `resumeSessionAt: messageUuid` (resume truncated there), `resumeDropsTurn` (validated cut). **High.**
- Process-free helpers: `listSessions`, `getSessionInfo`, `getSessionMessages`,
  `getSubagentMessages`, `forkSession(id, {upToMessageId})`, `rename/tag/archive/deleteSession`.
- Storage: `<configDir>/projects/<cwd, non-alphanumerics → '-'>/<id>.jsonl` (truncated + hash past
  200 chars). Keyed by cwd, but since CLI 2.1.223 resume-by-id also searches other projects. **High.**
- The helpers take `dir` but no config-dir option; the bundled code reads `CLAUDE_CONFIG_DIR` from
  the host process env. **Medium.**
- Conversation rewind: only by reopening with `resume` + `resumeSessionAt` (or a fork); no in-place
  rollback of a live process. **Medium-High.**
- Files: `enableFileCheckpointing` + `rewindFiles(userMessageUuid, {dryRun})`; needs
  `extraArgs: {'replay-user-messages': null}` to get the uuids. Tracks Write/Edit/NotebookEdit in
  the main thread only (not Bash, not subagents); does not touch the conversation. **High.**

## 7. settingSources

Omitted = **all** (`user`, `project`, `local`), "matches CLI defaults". `[]` isolates; `project` is
needed for CLAUDE.md; managed policy is always read. `resolveSettings()` previews without a spawn. **High.**

## 8. Accounts and auth

- Config home: `CLAUDE_CONFIG_DIR`; `.claude.json`, credentials and `projects/` then live inside it
  (verified with an empty scratch dir). Login: `claude auth login` (`--claudeai` default,
  `--console`, `--sso`, `--email`); also `claude setup-token`. **High.**
- Passive check: `claude auth status` (JSON default, `--text`). Logged out:
  `{"loggedIn":false,"authMethod":"none",...,"configDirectory":...}` and **exit code 1**. On an
  empty dir it created `.claude.json` and `backups/`, so it is not strictly read-only. **High.**

## 9. Subagents, background tasks, hooks

- Subagent messages carry `parent_tool_use_id` (the Agent tool_use id) plus `agent_id`,
  `subagent_type`, `task_description`. Only tool blocks are forwarded unless
  `forwardSubagentText: true`. Tool name is "Agent" in blocks but "Task" in the init list. **High.**
- Subagents run in the background by default (`async_launched`). Events: `task_started`
  (task_id, tool_use_id, is_backgrounded, parent_task_id), `task_progress`, `task_updated`,
  `task_notification` (completed/failed/stopped), and `background_tasks_changed` (full live set,
  replace semantics; the right source for pendingBackgroundWork). Without `perTaskStopAffordance`,
  `interrupt()` kills background tasks. **High.**
- Hooks: in-process callbacks, `hooks: {Event: [{matcher?, hooks:[fn], timeout?, onFailure?}]}`,
  35 events (PreToolUse, PermissionRequest, SubagentStart/Stop, Stop, SessionStart...).
  `session_state_changed` (idle | running | requires_action) is a handy status signal. **High.**

## 10. Usage, cost, context, limits

- `result`: `usage` (this turn, main loop only), `total_cost_usd` and `modelUsage` (cumulative,
  restored on resume: read the latest, never sum), `num_turns`, `terminal_reason`,
  `permission_denials`. Costs are client estimates. **High.**
- Context: `modelUsage[model].contextWindow` / `maxOutputTokens`; `getContextUsage()` gives
  totals and percentage. Per-step `output_tokens` is a placeholder; dedupe by `message.id`. **High.**
- Limits: `rate_limit_event` (`status` allowed/allowed_warning/rejected, `resetsAt`,
  `rateLimitType`, overage fields), `system/api_retry`, assistant `error: 'rate_limit' |
  'billing_error' | 'authentication_failed' | ...`, and exported `USAGE_LIMIT_ERROR_PREFIXES`,
  `USAGE_WARNING_PREFIXES`, `ORG_POLICY_LIMIT_PREFIXES` for text classification. **High** for the
  shapes, **Medium** for the runtime mix.

## 11. Launch control

`pathToClaudeCodeExecutable`; `spawnClaudeCodeProcess({command,args,cwd,env,signal})`; `cwd`;
`additionalDirectories`; `projectConfigRoot` (worktree takes project config from the main
checkout, as in rule 16); `env` **replaces** the child env (clean env is easy); `extraArgs`;
`stderr`; `debugFile`; `startup()` / `prewarm()` pre-spawn. **High.**

## 12. Bypass as root

Refused as root/sudo on **Linux/macOS** outside a recognized sandbox, before the first turn, as an
error result with `startup_failure_reason: 'bypass_root'`. Windows elevation is undocumented.
**High** (Linux/macOS), **Low** (Windows).

## 13. Side calls

String prompt plus `persistSession: false`, `tools: []`, `settingSources: []`,
`strictMcpConfig: true`, no `hooks`, `maxTurns: 1`, custom `systemPrompt`, `permissionMode:
'dontAsk'`, optional `outputFormat`. `settings: {disableAllHooks: true}` helps, but admin hooks
still run. `--bare` forces API-key auth, so it is unusable for subscriptions. Keep the instance env. **Medium-High.**

## 14. Catalogs

`supportedModels()` (value, displayName, supportsEffort, supportedEffortLevels,
supportsAutoMode...), `supportedCommands()`, `supportedAgents()`, `initializationResult()` are
`Query` methods, so they need a spawned CLI. Init seems to run before any user message, so an input
iterable that has not yielded should let us read them without a turn (**Medium**, live).
`commands_changed` pushes updates. No spawn-free catalog exists.

## 15. Packaging

- SDK: 31 files, **5.35 MB**, root entry uses only Node built-ins (zod and the MCP SDK are inlined;
  the `@anthropic-ai/sdk` peer is type-only). Node **>= 18.14**. **High.**
- CLI: a per-platform optional dependency holding one native, Bun-compiled executable
  (`@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`, **381 MB**; other platforms 398-428 MB),
  no `.node` addons. `manifest.json` pins CLI 2.1.337 with a tested-SDK list. npm also pulls about
  30 MB of peer deps unless excluded; the scratch `node_modules` totalled 423 MB. **High.**

## Mismatches with spec 05

1. **Settings sources** default to all three; the adapter must always pass `settingSources: []`
   (or the opted-in list). CLAUDE.md needs `project`.
2. **Mode default** is ambiguous (may be `auto`); always send it. `acceptEdits` auto-approves some
   shell file commands, so auto-edit is slightly wider than "commands ask". Full-access needs
   `allowDangerouslySkipPermissions` at session start or a later switch fails.
3. **No native option ids** for approvals: suggestions are `PermissionUpdate` objects with a
   destination. AskUserQuestion answers are keyed by question text with label values.
4. **Rollback** is not an in-place rewind: the conversation is cut by reopening with
   `resumeSessionAt`; files by `rewindFiles` (main-thread Write/Edit only, checkpointing on from
   the start). Declare it as partial.
5. **Root refusal** is Linux/macOS only and arrives as `startup_failure_reason: 'bypass_root'`.
6. **Config dir:** fine for the CLI child via `env`, but the standalone session helpers read the host
   process's `CLAUDE_CONFIG_DIR`. Two instances in one server process cannot share them; read the
   JSONL ourselves or call them from a per-instance child.
7. **Auth check** writes files into an empty config dir and reports logged-out as exit code 1.
8. **Catalogs are not passive:** they need a spawned CLI. Treat refresh as an explicit probe with
   isolation options, and cache it.
9. **Subagents:** no streamed text; tool blocks only unless `forwardSubagentText`. Background by
   default; `interrupt()` kills them unless `perTaskStopAffordance` + `stopTask`.
10. **Usage:** `total_cost_usd` / `modelUsage` are cumulative and restored on resume, so "dedupe"
    means "take the latest". `usage` already excludes subagents (rule 14).
11. **Installer size:** the bundled CLI is one 381 MB exe per platform. That is fine for the
    80-file budget but heavy in bytes. The alternative is to skip optional deps and use the user's
    `claude` via `pathToClaudeCodeExecutable` (needs CLI ≥ 2.1.326 for default `mcpServersDelivery`).
12. **Env (rule 5) fits:** `env` replaces the child env, but a clean Windows env must keep the
    essentials (PATH, SystemRoot, ...).

## Open questions (need a live session)

- Do `initializationResult()` / `supportedModels()` resolve before the first message, and does that
  spawn start MCP servers or hooks, or write a session file?
- Which mode a session starts in when none is passed.
- The real message sequence for a usage-limit hit (result error, assistant `rate_limit`, or both)
  and the units of `resetsAt`.
- Bypass mode when CodeForge runs elevated on Windows.
- Does `resumeSessionAt` work for turn-level rollback, and what does a `resumeDropsTurn` refusal
  look like?
- The minimal clean env for the native CLI on Windows (PATH, SystemRoot, USERPROFILE, TEMP, shell).
- Does `claude auth status` modify a populated config dir?
- The compressed installer cost of the 381 MB exe.
