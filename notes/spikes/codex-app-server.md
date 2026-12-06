# Spike: Codex app-server protocol

**Date:** 2026-12-05. **CLI:** codex-cli 0.174.0 on Windows 11.
**Schema:** generated outside the repo with `codex app-server generate-ts --out <dir>` and
`codex app-server generate-json-schema --out <dir>`, each also run with `--experimental`. Type
names below are from `v2/*.ts` unless marked otherwise.
**Other sources:** the docs at developers.openai.com/codex/app-server (redirects to
learn.chatgpt.com/docs/app-server), the openai/codex README at codex-rs/app-server, and three
passive probes: the handshake, read-only calls, deliberate invalid requests, and one run with an
empty `CODEX_HOME`. No thread or turn was started, nothing was configured, and identities are
not recorded.

## 1. Transport and framing (confidence: high, seen live)

- By default the server uses stdio, with one JSON message per line (`--listen` also takes unix,
  ws and off). It is JSON-RPC 2.0 **without the `"jsonrpc"` field**, both ways: the docs say so,
  no live message had it, and the `JSONRPC*` schemas lack it. Ids are strings or integers.
- Live, every server notification also had a top-level `emittedAtMs` (`ServerNotificationEnvelope`).
- Replies can arrive out of order, so match them by id. Closing stdin straight after writing the
  requests made the process exit without answering them.
- **Handshake:** the client sends `initialize` with `clientInfo {name, title, version}` and
  `capabilities` (`InitializeCapabilities`): `experimentalApi`, `requestAttestation`,
  `optOutNotificationMethods`, `requiredHumanApproval`, `explicitGatewayOauth` and `extensions`.
  The client then sends an `initialized` notification, the only `ClientNotification`.
- The reply (`InitializeResponse`) has `userAgent`, `codexHome`, `platformFamily` and
  `platformOs`. **It has no version field.** The version appears only inside `userAgent`
  (`<clientName>/0.174.0 (Windows …)`).
- Live, a request before initialize got `-32600 "Not initialized"`, and a second initialize got
  `-32600 "Already initialized"`. Unprompted `remoteControl/status/changed` and `account/updated`
  notifications arrived right after the handshake.

## 2. Thread lifecycle (confidence: high, schema)

- The methods are `thread/start`, `thread/resume`, `thread/fork`, `thread/list`,
  `thread/loaded/list`, `thread/read`, `thread/archive`, `thread/unarchive`, `thread/delete`,
  `thread/unsubscribe`, `thread/name/set`, `thread/compact/start`, `thread/revert`,
  `thread/turns/list` and `thread/items/list`.
- `ThreadStartParams` takes `cwd`, `model`, `modelProvider`, `approvalPolicy`, `sandbox` (the
  `SandboxMode` enum), `approvalsReviewer`, `baseInstructions`, `developerInstructions`, `config`
  (free-form overrides) and `ephemeral`. The response echoes the resolved values, with `sandbox`
  as a `SandboxPolicy` object.
- `thread/resume` takes `threadId` plus the same overrides, and `excludeTurns` (then page history
  with `thread/turns/list`). `Thread.status` is `notLoaded`, `idle`, `systemError`, or `active`
  with flags `waitingOnApproval` and `waitingOnUserInput`.

## 3. Turn lifecycle (confidence: high, schema; deltas not seen live)

- `turn/start` takes `threadId` and `input: UserInput[]`, and returns `{turn}`. It can also
  override `cwd`, `model`, `effort`, `summary`, `approvalPolicy` and `sandboxPolicy` for this
  turn and later ones; `sandboxPolicy` here is the object, not the enum.
- `UserInput` types: `text` (needs `text_elements`, which may be empty), `image` (url or fileId),
  **`localImage {path}`**, `audio`, `localAudio`, `skill` and `mention`.
- `turn/interrupt {threadId, turnId}` ends the turn as `interrupted`. Pending approvals get
  `serverRequest/resolved` (docs).
- **Steering exists and is stable:** `turn/steer {threadId, input, expectedTurnId}` returns
  `{turnId}` and fails if the id is not the active turn. Review and compact turns refuse it
  (`activeTurnNotSteerable`). Comments in `TurnStartParams` suggest `turn/start` on a busy thread
  also adds input to the active turn (unverified).
- Notifications: `turn/started` and `turn/completed` `{threadId, turn}`; `item/started` and
  `item/completed` `{item, threadId, turnId}`; `item/agentMessage/delta` and
  `item/commandExecution/outputDelta` `{threadId, turnId, itemId, delta}`. Also reasoning, plan
  and diff deltas, `item/fileChange/patchUpdated` and `item/mcpToolCall/progress`. There is no
  "item updated" event; deltas fill that role.
- `ThreadItem` types: userMessage, hookPrompt, agentMessage, functionCallOutput, plan, reasoning,
  commandExecution, fileChange, mcpToolCall, dynamicToolCall, collabAgentToolCall,
  subAgentActivity, webSearch, imageView, sleep, imageGeneration, entered/exitedReviewMode,
  contextCompaction.

## 4. Approvals: server-to-client requests (confidence: high, schema and docs)

| Method                                      | Key params                                                                                    | Reply                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `item/commandExecution/requestApproval`     | threadId, turnId, itemId, `kind` (command, humanCommand, writeStdin), command?, cwd?, reason? | `decision`: `accept`, `acceptForSession`, amendment objects, `decline`, `cancel` |
| `item/fileChange/requestApproval`           | threadId, turnId, itemId, reason?, grantRoot?                                                 | `decision`: `accept`, `acceptForSession`, `decline`, `cancel`                    |
| `item/permissions/requestApproval`          | threadId, turnId, itemId, cwd, reason, `permissions`                                          | `{permissions: granted subset, scope: turn or session}`                          |
| `item/tool/requestUserInput` (experimental) | questions[] (id, header, question, options, isSecret)                                         | `{answers: {[questionId]: {answers: string[]}}}`                                 |
| `mcpServer/elicitation/request`             | serverName, mode (form, url, …), message                                                      | `action`: `accept`, `decline`, `cancel`                                          |

- Some requests come only after an opt-in: `item/tool/call` (dynamic tools),
  `account/chatgptAuthTokens/refresh` (external tokens) and `attestation/generate`. The legacy
  `applyPatchApproval` and `execCommandApproval` serve only the deprecated turn APIs.
- **Declining:** command, file-change and elicitation requests have explicit `decline` and
  `cancel` values. Permissions and user-input requests have none; reply with an empty grant or
  empty answers (unverified).
- Order of events (docs): `item/started`, the request, the decision, `serverRequest/resolved
  {threadId, requestId}`, then `item/completed` with status completed, failed or declined.

## 5. Policy enums and mode mapping (confidence: enums high; mapping medium)

- `AskForApproval` is `untrusted`, `on-request` or `never`, or a `{granular:{…}}` object.
  `SandboxMode` is `read-only`, `workspace-write` or `danger-full-access`. `approvalsReviewer`
  must stay `user` (the alternatives let a model decide).
- Proposed mapping:
  - **full-access** = `danger-full-access` + `never`. This maps exactly.
  - **auto-edit** = `workspace-write` + `untrusted`.
  - **supervised** = `read-only` + `untrusted`.
- **Neither supervised nor auto-edit maps exactly.** Codex runs commands it judges safe and
  read-only (`ls`, `cat`, …) without asking, so "ask before every command" cannot be promised.
  In auto-edit, edits outside the workspace still ask, and workspace-write turns network off.
  The meaning of `untrusted` comes from the Codex docs, not the schema.

## 6. Auth and isolated home (confidence: high, seen live)

- **Passive read:** `account/read {refreshToken:false}` returns `{account, userId,
  requiresOpenaiAuth}`, where `account` is null, apiKey, chatgpt, amazonBedrock or gcp. The live
  reply also had `workspaceRouting`, a field the schema does not list. Avoid the legacy
  `getAuthStatus`: it can return the token itself.
- **Login:** `account/login/start` with type `apiKey`, `chatgpt` (returns `authUrl`) or
  `chatgptDeviceCode` (returns `verificationUrl` and `userCode`). Results arrive in
  `account/login/completed`. Related: `account/login/cancel`, `account/logout` and
  `account/updated`.
- **Home directory:** the `CODEX_HOME` environment variable (`InitializeResponse.codexHome` is
  documented as `$CODEX_HOME`). Live, an empty `CODEX_HOME` was honored: `account/read` returned
  null, and the server created its SQLite state files there.

## 7. Model list (confidence: high, seen live)

- `model/list {modelProvider?, cursor?, limit?, includeHidden?}` returns `{data, nextCursor}`.
- `Model` fields: `id`, `model`, `displayName`, `description`, `hidden`, `isDefault`,
  `supportedReasoningEfforts[] {reasoningEffort, description}`, `defaultReasoningEffort`,
  `inputModalities`, `serviceTiers`, `upgrade`. `ReasoningEffort` is an open string (live: low,
  medium, high, xhigh, max, ultra).
- It is passive and needs no thread or sign-in, but the list differs: 11 models signed out, 8
  signed in.

## 8. Usage, context and rate limits (confidence: schema high; error path not seen live)

- `thread/tokenUsage/updated {threadId, turnId, tokenUsage:{total, last, modelContextWindow}}`.
- `account/rateLimits/read` (answered live) gives windows with `usedPercent`,
  `windowDurationMins` and **`resetsAt` (Unix seconds)**, plus credits and `rateLimitReachedType`.
  `account/rateLimits/updated` sends sparse updates to merge into the last snapshot.
- Turn failures arrive as the `error` notification `{error, willRetry, threadId, turnId}` and as
  `turn/completed` with status `failed`. `error.codexErrorInfo` classifies the failure:
  `usageLimitExceeded`, `rateLimitExceeded`, `contextWindowExceeded`, `unauthorized`,
  `serverOverloaded`, spend limits, or `{httpConnectionFailed:{httpStatusCode}}`. **The error
  carries no reset time**; read it from the rate-limit snapshot.

## 9. Rollback and fork (confidence: high, seen live)

- **There is no `thread/rollback`.** Live it returned `-32600 "unknown variant thread/rollback"`,
  and the README says it was removed.
- The replacement is `thread/revert {threadId, beforeTurnId}`. It works only on **paginated**
  threads, changes only stored history (**files are not reverted**), and emits `thread/reverted`.
  Choosing the history mode at thread start is experimental, and the default is undocumented.
- `thread/fork {threadId, lastTurnId?, ephemeral?, overrides}` is stable. Forks carry
  `forkedFromId`.
- No protocol version is reported. Gate features on the CLI version, or probe a method and read
  the unknown-variant error.

## 10. Several threads per process (confidence: medium-high, docs and schema)

- One connection can run several threads, and starting or resuming a thread subscribes the
  connection to its events. Thread, turn and item notifications and approval requests carry
  `threadId`, and turn and item events also carry `turnId` and `itemId`.
- `thread/unsubscribe` ends a subscription. Idle threads unload after about 60 s and emit
  `thread/closed`. Account and rate-limit notifications have no `threadId`.

## 11. Errors and unknown messages (confidence: high, seen live)

- JSON-RPC errors are `{id, error:{code, message, data?}}`. Live, not-initialized,
  already-initialized, unknown methods **and missing params** all returned `-32600`. The docs
  also list `-32602`, `-32603` and `-32001` (overload, WebSocket only).
- `error.data.reason` (`serverShuttingDown`, `usageUnavailable`) or `error.data.type` gives a
  machine-readable cause.
- The unknown-method error lists every accepted method (usable for feature detection).
- The docs set no rule for unknown notifications, several types are open-ended, and live replies
  had unlisted fields: log and skip unknowns, parse leniently. Experimental methods and fields are
  rejected unless `experimentalApi` is set.

## 12. Regenerating the schema (confidence: high)

- `codex app-server generate-ts --out <dir> [--experimental] [--prettier <bin>]`
- `codex app-server generate-json-schema --out <dir> [--experimental]`
- Both commands are marked `[experimental]` in `--help`, and the output matches the installed CLI.

## Mismatches with spec 05

- **No version in the handshake.** Parse it from `userAgent` or run `codex --version`.
- **Rollback means revert.** `thread/rollback` is gone. `thread/revert` covers history only, works
  only on paginated threads, and needs an experimental option to choose the history mode. Declare
  rollback unsupported, or history-only.
- **Steer is not advertised** (stable in 0.174): gate on version or a probe; handle
  `activeTurnNotSteerable`.
- **Only full-access maps one-to-one.** The sandbox is an enum on thread start, an object on turns.
- **The approval set is wider** than command and file change, and two kinds have no decline.
- **Usage-limit errors carry no reset time**; no item-updated event (deltas instead); error codes
  are coarse (mostly `-32600`). `CODEX_HOME` per instance matches the spec.

## Open questions

- The default history mode, and `thread/revert` on a legacy thread (test in an isolated home).
- Does `turn/start` on a busy thread steer? How are user-input and permissions requests declined?
- What does `untrusted` let through on Windows, and does the Windows sandbox need
  `windowsSandbox/setupStart` first?
- Is there backpressure over stdio, and can a stuck thread block others in the same process?
