# Custom modules made with an agent — design

Date: 2026-12-12. Builds on the module board (decision 182) and `show_page` (decision 238).

## Why

Every board module today is part of CodeForge's code: a new one is written in this repository
and the app is rebuilt. The user wants to make modules from inside CodeForge instead: ask an agent
in any thread for "a module that shows X", and have it on the board straight away, with no rebuild
and no reinstall. Later, modules made this way can be shared and downloaded (TODO.md, P3, "A market
of modules"), so the format chosen now is the one the market will use.

## Three kinds of module

- **Core modules:** the ones that ship with CodeForge (chat, terminal, changes, files, preview,
  usage, commands, projects, to-do, MCP). Nothing about them changes: they stay in the app's code,
  are made in this repository and arrive with an app update.
- **Your modules:** made inside CodeForge with an agent, kept by the CodeForge server. This design.
- **Downloaded modules:** later, from the market. They are the same thing as "your modules", made
  by someone else, so this design must not depend on the user having written the module.

## Goals

- In any thread, the user asks the agent for a module. The agent builds it and saves it with a
  CodeForge tool. It appears at once in the board's module list (Arrange and the add menu) on
  every device, beside the core modules, and the user puts it on the board.
- Asking the agent again changes the module; every tile showing it reloads with the new version.
- A module can be anything a web page can be: a list, a chart, a form, a game, a scratchpad.
- A module can **read** information from CodeForge: the open thread, its runs and cost, its
  changes and files, the project's pull requests, usage.
- A module can keep **its own small data** (a scratchpad's text, a counter), kept by the server so
  it is the same on every device.
- The user can rename and delete a module. Deleting it takes it off the board.
- It looks like part of the app: the theme's colours and fonts, and it follows theme changes.

## Non-goals (for now)

- Modules that **change** things: run a command, send a message to the agent, commit, edit files.
  The bridge below is built so actions can be added later, each with the user's approval.
- The market: sharing, installing, updating someone else's module.
- Making core modules without a rebuild. Core modules stay in the code.
- Per-module settings (TODO.md, P3, "Settings for each module").
- An editor for a module's code inside CodeForge. The agent is the editor.
- Exporting and importing a module as a file. Cheap to add later; the market needs it anyway.

## Anti-goals

- A module reaching anything it was not given: the device's sign-in token, the app's storage,
  CodeForge's server, the network from script. A module from the market will be someone else's
  code, so the wall must hold against a hostile module, not just a buggy one.
- A module seeing more than the device showing it may see. A device paired with read-only access
  must not read more through a module than it can through the core modules.
- A broken or deleted module breaking the board. A tile whose module is gone or fails says so and
  the rest of the board works.

## Approaches

1. **A sandboxed page with one door to the app (chosen).** A module is an HTML page that runs in
   the same sealed frame as `show_page` pages: an origin of its own, no storage, no `fetch`. To
   get anything from CodeForge it sends a request through `postMessage`; the app checks it and
   answers or refuses. Any page the agent can write works; nothing passes the wall except
   answers to allowed requests. It works on every paired device and is safe for downloaded code.
2. **Load the module's code into the app** (a JavaScript bundle imported at runtime). The most
   power, and it would look exactly like a core module, but the module would run with the app's
   full access, the device token included. Dropped: one bad download could do anything, which
   rules out the market.
3. **Modules described as data** (a list of these items, a chart of that). Very safe, but only
   the shapes we planned for, which is the opposite of "any type of module". Dropped.

The user asked for something simple that allows any kind of module; approach 1 was proposed and
the user asked for this design to be written.

## How it works

### What a module is

A record kept by the server:

- `id` (made by the server), `name` (at most 60 characters), `icon` (a name from a fixed list of
  Lucide icons the client already ships; unknown names get the plain mark core modules use for
  unknown kinds), `size` and `min` in grid cells (checked against the grid like `MODULE_SPECS`),
  `page` (the hash of its HTML in the page store), `reads` (what it may ask for, below),
  `createdAt`, `updatedAt`, and the thread that last saved it.
- The HTML is kept in the existing page store (`server/src/pages.ts`, `<data>/pages/<hash>.html`,
  384 KB at most). A new version is a new hash; the record points at the latest. Old versions are
  not kept (an undo is a non-goal for now).
- The page sweep must keep pages a module names, as it keeps pages an item names.

Stored in a new table (next migration, 30) and changed through events, so every client learns of
a new or changed module the way it learns of a board change: `module.saved`, `module.renamed`,
`module.removed`, each with a reducer and handling in `client-runtime/src/state.ts`; the event
prefix goes into `isShellEvent` so clients receive them. Modules are server-wide, like the board.

### On the board

- A custom module goes on the board as a module of kind `custom:<id>`. The board's `kind` is
  already a plain string, so saved boards still parse.
- `boardProblem` learns of custom modules through an argument (the known custom ids and their
  sizes), so contracts stay pure: the server passes its modules, the web grid passes the
  client's. A `custom:<id>` that is not known is refused when a board is saved, like any unknown
  kind. Custom modules are not repeatable, like the core ones.
- Deleting a module also takes it off the board (one board change, made by the server with the
  delete). A board that still names a deleted module, from another device's stale copy, shows the
  tile's "not available" line instead of failing.
- Arrange's list and the add menu list custom modules after the core ones, with their own icon
  and a small mark saying they are yours. Rename and delete are in Arrange, on the module's row.
- In a tile the page fills the tile; the `size` message `show_page` pages send is ignored there.
- A custom module needs no worktree to show (`needsWorktree: false`). Requests that need one
  (changes, files) answer "not ready" until it exists, and the page decides what to show.

### Making and changing one: the agent's tools

Two new tools on CodeForge's tool server (`server/src/agentTools.ts`):

- `save_module`: `name`, `html`, and optional `id` (to change an existing one), `icon`, `size`,
  `reads`. Returns the module's id. Saving a module the user is not looking at is fine: it only
  appears in the list.
- `get_module`: with an `id`, returns the module's record and HTML so the agent can change it;
  without one, lists the modules (id, name, icon, what they read).

The text injected into every agent is budgeted at 1.5 KB and is already close to it (decision
238). The tool descriptions stay one line each; the full guide for writing a module (the bridge
API below, sizing, theme variables, an example) is returned by `get_module` when called without
an id, so an agent reads it only when it is making a module. The budget will still need a
reviewed bump (`notes/budgets.md`).

Saving is not an approval step: a module only shows things on the user's own board and cannot
change anything. Tools that change only CodeForge's own view are already allowed without asking
(decision 160).

### The door: what a module can ask for

The page gets a small script ahead of its own HTML, as `show_page` pages get the theme bridge
today, which gives it one object:

```js
const thread = await codeforge.read("thread");       // title, status, model, cost of the open thread
const files  = await codeforge.read("files", { path: "src" });
const text   = await codeforge.read("file", { path: "README.md" });
codeforge.on("thread", (thread) => { /* called again when it changes */ });
const notes  = await codeforge.data.get("notes");    // the module's own data
await codeforge.data.set("notes", "…");
```

- **Who answers:** the app in the browser, not the server. The tile's frame host takes each
  request, checks it, and answers from what the client already has or by calling the same server
  method a core module would, under the device's own token. A device that may not read files gets
  a refusal, exactly as its Files module would. Nothing new is opened on the server for reading.
- **What can be read** is a fixed list, kept in one place (a new file in contracts, so the agent's
  guide, the checks and the tests share it). First list: `thread` (the open thread: title,
  status, model, account, cost and tokens), `runs` (its recent runs, summarized), `changes` (the
  working tree's changed files with counts), `files` and `file` (the thread's folder, text only,
  within the size the Files module allows), `pullRequests` (the project's, as the pull request
  views have them), `usage` (as the Usage module shows it), `theme` (already sent). Each name is
  a request the module must list in its `reads`; a request it did not list is refused.
- **Updates:** `codeforge.on(name, fn)` sends the new value when the client's state changes, so a
  module does not poll. Only for what the client already keeps live (thread, runs, usage).
- **Its own data:** a key–value store per module kept by the server (`module.data.get` /
  `module.data.set`), at most 256 KB per module, removed with the module. This is the one write a
  module may do, and only to its own data. Reading it needs scope `read`; writing it needs scope
  `run`, like changing the board, so a read-only device sees a module's data but cannot change it.
  Last write wins across devices, like the board.
- **No network from script** (`connect-src 'none'`, as now). Scripts, styles and fonts may still
  load from `https`, so a module can use a chart library from a CDN, as `show_page` pages do.
- Every message is checked on both sides: the host answers only its own frame (`event.source`),
  ignores anything it does not recognize, and caps sizes; the page script ignores anything not
  from its parent.

### Later: actions and the market

Not built now, but the door is shaped for them:

- Actions (`codeforge.do("runTests")`) would be a second list, each needing the user's approval
  the first time a module uses it, shown the way agent approvals are.
- A downloaded module would show its `reads` (and later its actions) before it is installed. Its
  data and its board place work the same as for the user's own.

## Device and safety notes

- The frame is `sandbox="allow-scripts"` with the page store's CSP, as for `show_page`: an opaque
  origin, so no cookies, storage, device token or same-origin access to CodeForge.
- The signed, short-lived page address (`page.url`) is reused; a tile asks for a new address
  when the module's page changes or after a reconnect.
- Each tile answers only the requests of its own frame, for its own module's `reads`, using the
  thread the board is showing.
- Security checklist rows (`docs/security-checklist.md`) for: a request not in `reads`, a request
  beyond the device's scopes, a message from another frame, an oversized request or data value,
  a page trying `fetch`.

## Checks

- Contracts: `boardProblem` with known and unknown custom kinds, sizes from the module record.
- Server: the module store and its events; the sweep keeps module pages; `save_module` and
  `get_module` (create, change, bad size, unknown id, too large); deleting a module takes it off
  the board; the data store's limits.
- Web: the door's checks as pure functions, like `pageBridge.ts` (allowed, not in `reads`, scope
  refused, wrong source, bad shape).
- E2E: the fake ACP agent saves a module through `save_module`, and the module appears in the
  list (`e2e/src/acp.test.ts` already drives `show_page` this way).
- By hand, once: a module on the board reads the thread and keeps a note across a reload.

## Left to the builder

- The exact Lucide icon list, and the default size when the agent gives none (suggested: 3 × 6,
  like To-do).
- How the page script, the host and the agent guide share the list of reads (one contracts file
  is the suggestion).
- The wording of the guide returned by `get_module`, within the tool text budget.
- Names of the commands, events and table columns, following the existing ones.
