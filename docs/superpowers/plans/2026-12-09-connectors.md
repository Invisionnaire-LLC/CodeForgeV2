# Connectors Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each Claude account lists its claude.ai connectors with their state, and the user can switch one or all of them off for that account.

**Architecture:** The Claude adapter reads the running session's server list from the SDK and reports the connectors' names and states to the server, along the path the model catalog takes (internal command → event → field on the account). The user's off-list is a second field on the account, set by a client command; the adapter turns it into SDK settings at session start and switches open sessions live. The web shows both in the account dialog.

**Tech Stack:** TypeScript, zod contracts, the event-sourced core (deciders and reducers), SQLite migrations, `@anthropic-ai/claude-agent-sdk` 0.3.337, React, vitest.

**Spec:** `docs/superpowers/specs/2026-12-09-connectors-design.md`

## Global Constraints

- A connector is on unless the user turned it off; one that appears later is on.
- Only a connector's name and status are stored or logged: no URLs, tool lists or tokens.
- The server makes no request to the internet for this; everything comes from the CLI's session.
- `settingSources: []` stays. Nothing is read from `~/.claude/settings.json`.
- Side calls keep `strictMcpConfig: true` with no servers.
- Core is pure. Every new event has a reducer and a case in `client-runtime/src/state.ts`.
- Storage changes are migration 24 (the latest shipped is 23); no earlier migration is edited.
- All text through `t()`, in `i18n/en.ts` and `i18n/es.ts` with the same placeholders.
- A new button registers its action in `web/src/commands/registry.ts`.
- New web code loads with the Accounts chunk, not the entry script (app scripts are at 382.2 KB of 400 KB).
- Recorded fixtures stay free of connector names (`fixtures.ts` already strips `mcp_servers`).
- When a script writes files, write `\n` and `\b` escapes with care (see `CLAUDE.md`).
- Commits go straight to `main`. The working tree already holds the user's own uncommitted edits to `TODO.md` and `packages/web/src/styles.css`: stage files by name, and tell the user before a commit takes either of those two files.
- Before calling the work done: `pnpm verify`, `pnpm --filter @codeforge/web build`, `pnpm budgets:web`.

## Review Focus

1. The SDK's status call rejects, or the method is missing on an older CLI: the session opens and runs turns as if there were no connectors. (Task 3)
2. The same connectors reported in another order: no event is written. (Task 2)
3. A connector the user turned off that the last session did not report: still listed, as Off, and can be turned on. (Task 5)
4. A switch while the account has no open session, or its adapter is not built: stored, no error. (Task 4)
5. A report with a very long name, a duplicate name or hundreds of entries: names over 200 characters and entries past 100 are dropped, duplicates collapse, and nothing throws. (Task 3)

## File Structure

| File                                                                              | Change                                                                        |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `packages/contracts/src/entities.ts`                                              | `ConnectorStatus`, `Connector`, `ConnectorsOff`; two fields on `InstanceView` |
| `packages/contracts/src/commands.ts`                                              | client command `instance.setConnectors`, admin                                |
| `packages/contracts/src/events.ts`                                                | `instance.connectorsChanged`, `instance.connectorsOffChanged`                 |
| `packages/core/src/commands.ts`                                                   | internal command `instance.connectors`                                        |
| `packages/core/src/decide/instance.ts`, `decide/index.ts`                         | deciders                                                                      |
| `packages/core/src/reduce/instances.ts`                                           | two reducers                                                                  |
| `packages/client-runtime/src/state.ts`                                            | two event cases                                                               |
| `packages/server/src/db/migrations.ts`, `db/store.ts`                             | migration 24, column mapping                                                  |
| `packages/providers-claude/src/connectors.ts` (new)                               | pure mapping between SDK shapes and ours                                      |
| `packages/providers-claude/src/adapter.ts`                                        | start settings, report, live switch                                           |
| `packages/server/src/providers.ts`, `app.ts`                                      | wiring                                                                        |
| `packages/web/src/components/settings/connectors.ts` (new)                        | pure rows for the list                                                        |
| `packages/web/src/components/settings/AccountConnectors.tsx` (new)                | the section                                                                   |
| `packages/web/src/components/settings/AccountDialog.tsx`                          | shows the section                                                             |
| `packages/web/src/commands/registry.ts`, `i18n/en.ts`, `i18n/es.ts`, `styles.css` | action, text, row styles                                                      |

---

### Task 1: Live check of the SDK (spike)

Throwaway. No product code, no commit. It starts one real Claude session on the default account.

**Files:**

- Create (scratch, outside the repo): a script that imports `query` from the repo's installed SDK.

- [ ] **Step 1: Write the script.** Start `query()` with `settingSources: []`, `maxTurns: 1`, `persistSession: false`, a streaming prompt that sends nothing yet. Call `mcpServerStatus()` before any turn and print only `name`, `status`, `scope`, `source` of each entry.
- [ ] **Step 2: Answer question 2.** Record whether the list is complete before the first turn (or entries are `pending`), and which of `scope` / `source` reads `claudeai`.
- [ ] **Step 3: Answer question 1.** Start again with `settings: { deniedMcpServers: [{ serverName: <one connector> }] }`, then with `settings: { disableClaudeAiConnectors: true }`. Record whether the denied one is absent or `disabled`, and whether all are gone.
- [ ] **Step 4: Answer question 3.** In a session with none denied, call `toggleMcpServer(<one connector>, false)`, read the status, toggle it back, read again.
- [ ] **Step 5: Write the findings** as three lines at the top of Task 3 in this file, and apply the spec's fallbacks where one failed: names not honoured at start → Task 3 switches off with `toggleMcpServer` after the list arrives and before the first turn; live toggle refused → Task 4's hook is dropped and the section's hint reads "from the next thread session" only.

---

### Task 2: The account's connector data, end to end without an agent

**Files:**

- Modify: `packages/contracts/src/entities.ts`, `commands.ts`, `events.ts`
- Modify: `packages/core/src/commands.ts`, `decide/instance.ts`, `decide/index.ts`, `reduce/instances.ts`
- Modify: `packages/client-runtime/src/state.ts`
- Modify: `packages/server/src/db/migrations.ts`, `db/store.ts`
- Test: `packages/server/src/accounts.test.ts`

**Interfaces:**

- Produces (contracts):
  - `ConnectorStatus = z.enum(["connected", "needs-auth", "pending", "failed", "disabled"])`
  - `Connector = z.object({ name: z.string().min(1).max(200), status: ConnectorStatus })`
  - `ConnectorsOff = z.object({ all: z.boolean(), names: z.array(z.string().min(1).max(200)).max(100) })`
  - `InstanceView.connectors: Connector[]` (default `[]`, max 100), `InstanceView.connectorsOff: ConnectorsOff` (default `{ all: false, names: [] }`)
  - Client command `instance.setConnectors`, payload `{ instanceId, all?: boolean, connector?: { name: string, off: boolean } }`, role `admin`
  - Events `instance.connectorsChanged { instanceId, connectors }` and `instance.connectorsOffChanged { instanceId, connectorsOff }`
- Produces (core): internal command `{ type: "instance.connectors"; payload: { instanceId: InstanceId; connectors: Connector[] } }`

- [ ] **Step 1: Write the failing tests** in `accounts.test.ts`, in a new `describe("connectors")`. Seed a Claude account with `h.submit({ type: "instance.seed", … account(OTHER, { kind: "claude" }) })` as the file's other tests seed accounts.

```ts
it("stores what a session reports, once", () => {
  const gmail = { name: "claude.ai Gmail", status: "connected" } as const;
  const slack = { name: "claude.ai Slack", status: "needs-auth" } as const;
  h.submit({
    type: "instance.connectors",
    payload: { instanceId: OTHER, connectors: [slack, gmail] },
  });
  expect(h.store.read.instance(OTHER)?.connectors).toEqual([gmail, slack]); // kept sorted by name
  const before = h.events.length;
  h.submit({
    type: "instance.connectors",
    payload: { instanceId: OTHER, connectors: [gmail, slack] },
  });
  expect(h.events.length).toBe(before); // same list, other order: nothing written
});

it("turns one connector off and on, and all of them", () => {
  const set = (payload: object) =>
    h.client({ type: "instance.setConnectors", payload: { instanceId: OTHER, ...payload } });
  set({ connector: { name: "claude.ai Gmail", off: true } });
  set({ connector: { name: "claude.ai Gmail", off: true } }); // again: no duplicate
  expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({
    all: false,
    names: ["claude.ai Gmail"],
  });
  set({ all: true });
  expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({
    all: true,
    names: ["claude.ai Gmail"],
  });
  set({ all: false, connector: { name: "claude.ai Gmail", off: false } });
  expect(h.store.read.instance(OTHER)?.connectorsOff).toEqual({ all: false, names: [] });
});

it("refuses accounts that are not Claude, and survives a restart", async () => {
  expect(
    h.client({
      type: "instance.setConnectors",
      payload: { instanceId: REPLAY_INSTANCE_ID, all: true },
    }),
  ).toMatchObject({ status: "rejected", error: { code: "connectors_unsupported" } });
  h.client({ type: "instance.setConnectors", payload: { instanceId: OTHER, all: true } });
  await h.crashAndRestart();
  expect(h.store.read.instance(OTHER)?.connectorsOff.all).toBe(true);
});
```

- [ ] **Step 2: Run them and see them fail.** `pnpm vitest run packages/server/src/accounts.test.ts -t connectors` → fails on the unknown command types.
- [ ] **Step 3: Contracts.** Add the schemas, fields, command (with its `admin` role entry and its place in the client command union) and events listed under Interfaces. Add `connectors_unsupported` wherever error codes are listed.
- [ ] **Step 4: Core.**
  - `decideInstanceReport` gains the `instance.connectors` case: sort by name, compare with the stored list as the other cases do (`same`), drop when unchanged, else emit `instance.connectorsChanged` with the sorted list.
  - `decideInstanceSetConnectors(payload, read): Decision` in `decide/instance.ts`: `not_found` for no account; `connectors_unsupported` unless `instance.kind === "claude"`; apply `all` and `connector` to the stored value (names unique, sorted, at most 100; a 101st is rejected with `invalid`); `accept([])` when nothing changed; else `instance.connectorsOffChanged`.
  - Route both in `decide/index.ts`; add both reducers in `reduce/instances.ts` (`write.updateInstance`).
- [ ] **Step 5: Storage.** Migration 24, name `connectors`: `ALTER TABLE provider_instances ADD COLUMN connectors TEXT;` and `ADD COLUMN connectors_off TEXT;`. Map both in `db/store.ts` as JSON, reading null as the defaults.
- [ ] **Step 6: Client state.** Add both event types to the fall-through list at `client-runtime/src/state.ts:283`.
- [ ] **Step 7: Run.** The three tests pass; `pnpm typecheck` passes (the `account()` helpers in tests need the two new fields or rely on the defaults).
- [ ] **Step 8: Commit** the files above: `Accounts store their connectors and which ones are off`.

---

### Task 3: The Claude adapter reports connectors and starts sessions with the off ones denied

**Task 1 findings (CLI 2.1.341, SDK 0.3.337, 2026-12-09):**

1. `deniedMcpServers: [{ serverName }]` at start leaves that connector out of the list entirely (absent, not `disabled`); `disableClaudeAiConnectors: true` at start leaves none.
2. `mcpServerStatus()` answers at once but empty; the connectors arrive within a few seconds, before any turn. Both `scope` and `source` read `claudeai`.
3. `toggleMcpServer(name, false)` shows `disabled`; `true` brings it back to `connected`.

So: the adapter reads the list at 3 s, 10 s and 30 s after open and after every turn; an empty read is reported only after a turn; nothing is reported while the session runs with all connectors off. Live "all off / on" toggles each connector by name (verified) instead of `applyFlagSettings` (not verified).

**Files:**

- Create: `packages/providers-claude/src/connectors.ts`, `connectors.test.ts`
- Modify: `packages/providers-claude/src/adapter.ts`, `adapter.test.ts`, `index.ts`

**Interfaces:**

- Consumes: `Connector`, `ConnectorsOff` from contracts.
- Produces:
  - `connectorsFrom(status: readonly { name: string; status: string; scope?: string; source?: string }[]): Connector[]`
  - `connectorSettings(off: ConnectorsOff): { disableClaudeAiConnectors?: true; deniedMcpServers?: { serverName: string }[] }`
  - `ClaudeHost.connectorsOff?(): ConnectorsOff` and `ClaudeHost.reportConnectors?(list: Connector[]): void`

- [ ] **Step 1: Write the failing tests** in `connectors.test.ts`.

```ts
it("keeps only claude.ai connectors, by name and status", () => {
  expect(
    connectorsFrom([
      { name: "claude.ai Slack", status: "needs-auth", scope: "claudeai" },
      { name: "codeforge", status: "connected", scope: "dynamic" },
      { name: "claude.ai Gmail", status: "connected", source: "claudeai" },
      { name: "claude.ai Gmail", status: "connected", source: "claudeai" },
      { name: "x".repeat(201), status: "connected", scope: "claudeai" },
      { name: "claude.ai Odd", status: "who-knows", scope: "claudeai" },
    ]),
  ).toEqual([
    { name: "claude.ai Gmail", status: "connected" },
    { name: "claude.ai Odd", status: "failed" }, // an unknown status reads as failed
    { name: "claude.ai Slack", status: "needs-auth" },
  ]);
});

it("caps a report at 100 connectors", () => {
  const many = Array.from({ length: 150 }, (_, i) => ({
    name: `claude.ai ${String(i).padStart(3, "0")}`,
    status: "connected",
    scope: "claudeai",
  }));
  expect(connectorsFrom(many)).toHaveLength(100);
});

it("turns the off-list into start settings", () => {
  expect(connectorSettings({ all: false, names: [] })).toEqual({});
  expect(connectorSettings({ all: false, names: ["claude.ai Gmail"] })).toEqual({
    deniedMcpServers: [{ serverName: "claude.ai Gmail" }],
  });
  expect(connectorSettings({ all: true, names: ["claude.ai Gmail"] })).toEqual({
    disableClaudeAiConnectors: true,
  });
});
```

And in `adapter.test.ts`, extending `fakeSdk()` to capture `args.options.settings` and to take a `mcpServerStatus` implementation:

```ts
it("starts a session with the account's off connectors denied and reports the rest", async () => {
  // host.connectorsOff = () => ({ all: false, names: ["claude.ai Gmail"] })
  // fake mcpServerStatus resolves [{ name: "claude.ai Slack", status: "connected", scope: "claudeai" }]
  expect(sdk.options.settings).toEqual({ deniedMcpServers: [{ serverName: "claude.ai Gmail" }] });
  await vi.waitFor(() =>
    expect(reported).toEqual([[{ name: "claude.ai Slack", status: "connected" }]]),
  );
});

it("opens and runs when the status call fails or is missing", async () => {
  // once with mcpServerStatus rejecting, once with the method absent
  await expect(open("supervised")).resolves.toBeDefined();
  expect(reported).toEqual([]);
});
```

- [ ] **Step 2: Run them and see them fail.** `pnpm vitest run packages/providers-claude`.
- [ ] **Step 3: Implement `connectors.ts`.** A connector is an entry whose `scope` or `source` is `claudeai` (use what Task 1 found; keep both checks).
- [ ] **Step 4: Adapter.** In `openSession`, next to `settingSources: []`, spread `settings: connectorSettings(off)` when `host.connectorsOff` exists and the result is not empty. After the session is created, without awaiting it in `openSession`, call `mcpServerStatus()` and pass `connectorsFrom(...)` to `host.reportConnectors`; do the same after each turn's result. Any error is `host.logger.warn("connectors not read", …)` with no connector data in the log line. The one-shot side call is untouched.
- [ ] **Step 5: Run.** All of `packages/providers-claude` passes.
- [ ] **Step 6: Commit:** `Claude sessions report their connectors and start with the account's off ones denied`.

---

### Task 4: The server wires accounts to the adapter, and a switch reaches open sessions

**Files:**

- Modify: `packages/providers-claude/src/adapter.ts`, `adapter.test.ts`
- Modify: `packages/server/src/providers.ts`, `packages/server/src/app.ts`
- Test: `packages/server/src/providers.test.ts`

**Interfaces:**

- Consumes: Task 2's command and events; Task 3's host members.
- Produces:
  - The object `createClaudeAdapter` returns gains `applyConnectors(off: ConnectorsOff): Promise<void>`.
  - `Providers.connectorsChanged(instanceId: InstanceId): Promise<void>` in `providers.ts`.

- [ ] **Step 1: Write the failing tests.**

In `adapter.test.ts` (fake SDK records `toggleMcpServer` and `applyFlagSettings` calls):

```ts
it("switches open sessions when the off-list changes", async () => {
  // session opened with { all: false, names: [] }
  await adapter.applyConnectors({ all: false, names: ["claude.ai Gmail"] });
  expect(sdk.toggles).toEqual([["claude.ai Gmail", false]]);
  await adapter.applyConnectors({ all: false, names: [] });
  expect(sdk.toggles.at(-1)).toEqual(["claude.ai Gmail", true]);
  await adapter.applyConnectors({ all: true, names: [] });
  expect(sdk.flags.at(-1)).toEqual({ disableClaudeAiConnectors: true });
  await adapter.applyConnectors({ all: false, names: [] });
  expect(sdk.flags.at(-1)).toEqual({ disableClaudeAiConnectors: null });
});

it("keeps going when a session refuses the switch, and does nothing with no session open", async () => {
  // toggleMcpServer rejects
  await expect(
    adapter.applyConnectors({ all: false, names: ["claude.ai Gmail"] }),
  ).resolves.toBeUndefined();
});
```

In `providers.test.ts`: with the default Claude account's adapter not built, `connectorsChanged(id)` resolves and throws nothing.

- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Adapter.** Keep a set of open sessions inside `createClaudeAdapter`, each with the off-list it last applied (removed on exit and close). `applyConnectors` diffs each session's applied list against the new one: `toggleMcpServer(name, !off)` per changed name, `applyFlagSettings({ disableClaudeAiConnectors: true | null })` when `all` changed. A refusal is logged as a warning and leaves that session's applied list as it was.
- [ ] **Step 4: Server.** In the Claude branch of `build()` in `providers.ts`: `connectorsOff: () => read.instance(instance.id)?.connectorsOff ?? { all: false, names: [] }` and `reportConnectors: (connectors) => submit({ type: "instance.connectors", payload: { instanceId: instance.id, connectors } })`. `connectorsChanged(id)` looks up the cached adapter for `id` and calls `applyConnectors` with the account's current value when the adapter has that method. In `app.ts`'s `engine.onEvents`, call `providers.connectorsChanged(instanceId)` on `instance.connectorsOffChanged`, catching and logging a rejection.
- [ ] **Step 5: Run.** `pnpm vitest run packages/providers-claude packages/server/src/providers.test.ts packages/server/src/accounts.test.ts`.
- [ ] **Step 6: Commit:** `Switching a connector reaches the account's open Claude sessions`.

---

### Task 5: The Connectors section in the account dialog

**Files:**

- Create: `packages/web/src/components/settings/connectors.ts`, `connectors.test.ts`, `AccountConnectors.tsx`
- Modify: `packages/web/src/components/settings/AccountDialog.tsx`
- Modify: `packages/web/src/commands/registry.ts`, `packages/web/src/i18n/en.ts`, `packages/web/src/i18n/es.ts`, `packages/web/src/styles.css`

**Interfaces:**

- Consumes: `InstanceView.connectors`, `InstanceView.connectorsOff`, command `instance.setConnectors`.
- Produces: `connectorRows(instance: Pick<InstanceView, "connectors" | "connectorsOff">): { name: string; label: string; state: "connected" | "needs-auth" | "pending" | "failed" | "off"; on: boolean }[]`

- [ ] **Step 1: Write the failing tests** in `connectors.test.ts`.

```ts
it("lists reported connectors and the ones turned off, sorted by label", () => {
  expect(
    connectorRows({
      connectors: [
        { name: "claude.ai Slack", status: "needs-auth" },
        { name: "claude.ai Gmail", status: "connected" },
        { name: "claude.ai Notion", status: "disabled" },
      ],
      connectorsOff: { all: false, names: ["claude.ai Gmail", "claude.ai ClickUp"] },
    }),
  ).toEqual([
    { name: "claude.ai ClickUp", label: "ClickUp", state: "off", on: false }, // off, not reported
    { name: "claude.ai Gmail", label: "Gmail", state: "off", on: false }, // the switch wins
    { name: "claude.ai Notion", label: "Notion", state: "pending", on: true }, // on here, not yet connected
    { name: "claude.ai Slack", label: "Slack", state: "needs-auth", on: true },
  ]);
});

it("shows every row as off when all are off, keeping each one's own switch", () => {
  const rows = connectorRows({
    connectors: [{ name: "claude.ai Slack", status: "connected" }],
    connectorsOff: { all: true, names: [] },
  });
  expect(rows).toEqual([{ name: "claude.ai Slack", label: "Slack", state: "off", on: true }]);
});
```

- [ ] **Step 2: Run them and see them fail.** `pnpm vitest run packages/web/src/components/settings/connectors.test.ts`.
- [ ] **Step 3: Implement `connectorRows`.** The label is the name without a leading `claude.ai `.
- [ ] **Step 4: Text.** Keys in `en.ts` with their Spanish in `es.ts`:

| Key                           | English                                                                                                                                                                             |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connectors.title`            | Connectors                                                                                                                                                                          |
| `connectors.hint`             | Agents on this account can use these. In Full access mode they do not ask first. Changes reach open threads right away when the agent allows it, otherwise from their next session. |
| `connectors.empty`            | Connectors show here after this account's first thread.                                                                                                                             |
| `connectors.allOff`           | Turn all off                                                                                                                                                                        |
| `connectors.allOn`            | Turn all on                                                                                                                                                                         |
| `connectors.switch`           | Use {connector}                                                                                                                                                                     |
| `connectors.state.connected`  | Connected                                                                                                                                                                           |
| `connectors.state.needs-auth` | Needs sign-in                                                                                                                                                                       |
| `connectors.state.pending`    | Connecting                                                                                                                                                                          |
| `connectors.state.failed`     | Failed                                                                                                                                                                              |
| `connectors.state.off`        | Off                                                                                                                                                                                 |
| `connectors.signIn`           | Sign in on claude.ai                                                                                                                                                                |
| `action.toggleConnectors`     | Turn all connectors off or on                                                                                                                                                       |

- [ ] **Step 5: `AccountConnectors.tsx`.** Props `{ instance: InstanceView }`. Renders the heading, the hint, the all-off / all-on button, and one row per `connectorRows` entry: label, state chip, a checkbox switch labelled with `connectors.switch`, and `connectors.signIn` as plain text beside a `needs-auth` row. With `connectorsOff.all`, rows are dimmed and their switches disabled. Switches and the button are disabled without `useCan("admin")`. Each sends `instance.setConnectors`. Add `"account.toggleConnectors": { label: "action.toggleConnectors", shortcut: null }` to `ACTIONS` and register it with `useAction`, enabled under the button's own condition.
- [ ] **Step 6: Show it.** In `AccountDialog.tsx`, render `<AccountConnectors instance={instance} />` after the facts list when `instance.kind === "claude"`. Row styles follow the dialog's existing classes; add only what is missing to `styles.css`.
- [ ] **Step 7: Check.** `pnpm verify`, `pnpm --filter @codeforge/web build`, `pnpm budgets:web`. Then one look in the browser at the dialog (the switch layout and dimmed state are the part tests cannot show): dev server `packages/server/src/main.ts serve`, port 4319.
- [ ] **Step 8: Commit:** `The account dialog lists a Claude account's connectors and switches them`.

---

### Task 6: Records

**Files:**

- Modify: `notes/decisions.md`, `docs/rules-checklist.md`, `docs/security-checklist.md`, `TODO.md`, `CLAUDE.md`

- [ ] **Step 1: `notes/decisions.md`**, next number after 271: what was built, that it is decision 43's per-account setting, Task 1's three findings, and the one departure from the design (a refused live switch is logged and covered by the hint, not sent as a notice: notices in this codebase belong to a thread, and a switch belongs to an account).
- [ ] **Step 2: `docs/rules-checklist.md`** rows: off connector denied at session start → `adapter.test.ts`; report keeps only name and status → `connectors.test.ts` (providers-claude); non-Claude account refused → `accounts.test.ts`; unchanged report writes nothing → `accounts.test.ts`.
- [ ] **Step 3: `docs/security-checklist.md`:** connectors are on by default and callable without asking in Full access mode, by the user's choice on 2026-12-09; the switch is admin-only; nothing but name and status is stored.
- [ ] **Step 4: `TODO.md`,** under Tools: add `- [x] **Connectors.** …` and leave the two existing items open. `CLAUDE.md`, "Where things stand": one bullet naming the adapter's `connectors.ts` and the decision number.
- [ ] **Step 5: `pnpm verify`, then commit:** `Connectors: decisions, checklists and TODO` (see the Global Constraints note on `TODO.md`).
