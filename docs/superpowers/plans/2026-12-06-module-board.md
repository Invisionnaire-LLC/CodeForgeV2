# Module Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task (the user does not want subagents). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the thread page's fixed side panel and terminal drawer with a per-project board of modules that snap to a 12 × 12 grid.

**Architecture:**

- The board is project data. It's checked in contracts, decided and reduced in core, stored as JSON on `projects`, and kept in client state like `defaultInstanceId`.
- The web side has three layers:
  - pure grid math in `web/src/board/grid.ts`;
  - a module registry in `modules.tsx`;
  - `Board.tsx`, which renders the tiles and handles arrange mode (pointer and keyboard).
- `ThreadPage` keeps its state and `WorkspaceUi`. It hands the chat to the board as one module and loses its tabs and drawer.

**Tech Stack:** TypeScript, zod (contracts), node:sqlite, React 19, zustand, CSS Grid, vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-module-board-design.md`

## Global Constraints

- Grid: 12 columns × 12 rows. Tiles never overlap, and there is at most 40 tiles.
- Exactly one chat per board. The chat is alone in its tile and can't be removed.
- In this version every module kind appears at most once.
- Minimum and default sizes (columns × rows):

  | Module                  | Minimum | Default |
  | ----------------------- | ------- | ------- |
  | chat                    | 4×4     | 6×12    |
  | terminal                | 3×2     | 6×4     |
  | changes, files, preview | 3×3     | 6×8     |
  | usage                   | 2×1     | 3×2     |
  | commands                | 2×2     | 3×4     |
  | git                     | 2×1     | 3×2     |

- Below 900 px of board width, tiles stack in one column in reading order, and arranging is off.
- `project.setBoard` has scope `run`. A bad board is rejected with `validation_failed`.
- `ProjectView.board` is `null` until the board is changed, and null means the default board:
  - chat at 0,0, 7×8;
  - changes, files and preview as tabs at 7,0, 5×8;
  - terminal at 0,8, 12×4.
- UI text only through `t()`, in both `en.ts` and `es.ts`. New buttons are registered in `commands/registry.ts` (S71).
- Schema change: migration **18**. Never edit a shipped migration.
- Before each commit, `pnpm verify` passes. Run `git checkout pnpm-lock.yaml` before `git add -A`.
- The decision is numbered **182** in `notes/decisions.md`.
- Web budgets stay under their ceilings: entry script 280 KB gzipped, all CSS 12 KB.

## Review Focus

1. **A saved board from an older or newer client.** An unknown module kind, or more tiles than allowed, must not crash the page. The client falls back to the default board, and the server rejects saving it. Covered in Task 1 (`ProjectView` parse) and Task 4 (`boardOf`).
2. **Two devices editing at once.** The page must follow the server's board when a `project.boardChanged` event arrives, unless it has a save in flight. A rejected save shows the server's board again with a notice. Covered in Task 4.
3. **A tile whose module the user may not use.** Without the `terminal` scope, the terminal tile shows "not available" and isn't in the add list. Covered in Task 5.
4. **A worktree that isn't ready.** Every module except the chat and usage shows the existing "setting up the worktree" text instead of a broken view. Covered in Task 5.
5. **Text selection and scrolling while not arranging.** Pointer handlers are only attached in arrange mode, so a drag in the terminal never moves a tile. Covered in Task 7 (a test that `onPointerDown` is absent outside arrange mode).

---

### Task 1: Board contract

**Files:**

- Create: `packages/contracts/src/board.ts`
- Modify: `packages/contracts/src/index.ts` (export it)
- Modify: `packages/contracts/src/entities.ts:31-41` (`ProjectView.board`)
- Modify: `packages/contracts/src/commands.ts` (command `project.setBoard`, its scope `run`, and `ClientCommand` union)
- Modify: `packages/contracts/src/events.ts` (event `project.boardChanged`)
- Test: `packages/contracts/src/contracts.test.ts`

**Interfaces:**

- Produces:
  - `MODULE_KINDS = ["chat","terminal","changes","files","preview","usage","commands","git"] as const`;
  - `type ModuleKind`;
  - `MODULE_SPECS: Record<ModuleKind, { min: {w,h}; size: {w,h}; repeatable: boolean }>`, with the values from Global Constraints;
  - `BOARD_COLUMNS = 12`, `BOARD_ROWS = 12`, `MAX_TILES = 40`.
- Produces zod schemas:
  - `BoardModule { id: string 1..64, kind: z.string() }`. The kind is any string, so that a newer client's board still parses.
  - `BoardTile { id: string 1..64, x: int 0..11, y: int 0..11, w: int 1..12, h: int 1..12, modules: BoardModule[] 1..8, active: int ≥0 }`.
  - `Board { version: z.literal(1), tiles: BoardTile[] max 40 }`.
- Produces `boardProblem(board: Board): string | null`. It returns the first problem in English (for logs), or null if the board is fine. It checks, in this order:
  1. every tile is inside the grid (`x+w ≤ 12`, `y+h ≤ 12`);
  2. every module kind is known;
  3. tile ids and module ids are unique;
  4. there is exactly one chat, alone in its tile;
  5. no kind appears twice unless it's `repeatable`;
  6. each tile is at least the largest `min` of its modules;
  7. `active < modules.length`;
  8. no two tiles overlap.
- Produces:
  - `ProjectView.board: Board.nullable().default(null)`;
  - command `project.setBoard { projectId: ProjectId, board: Board }`;
  - event `project.boardChanged { projectId: ProjectId, board: Board }`.

- [ ] **Step 1: Write the failing tests** in `contracts.test.ts`, in `describe("board")`:
  - `boardProblem` returns null for a board with a chat at 0,0 6×12 and changes at 6,0 6×8.
  - It returns a problem for each of these cases:
    - a tile at x 10, w 4;
    - kind `"weather"`;
    - two tiles with the same id;
    - no chat;
    - a chat with a second module in its tile;
    - two `changes`;
    - a terminal 2×2;
    - `active` 1 with one module;
    - two tiles overlapping by one cell.
  - A `ProjectView` without `board` parses with `board: null`.
  - A board with 41 tiles fails `Board.safeParse`.

- [ ] **Step 2: Run** `pnpm --filter @codeforge/contracts test`. Expected: FAIL, `boardProblem` is not exported.

- [ ] **Step 3: Implement** `board.ts`, and add the field, command, scope and event. Overlap check: mark cells in a 12×12 boolean array.

- [ ] **Step 4: Run** the contracts tests. Expected: PASS. Then run `pnpm typecheck`. It now fails in `core/src/decide/project.ts`, which creates a `ProjectView` without `board`. Add `board: null` there, in project creation.

- [ ] **Step 5: Commit** `Board contract: schema, module sizes, checks, setBoard command`.

### Task 2: Store and decide the board

**Files:**

- Modify: `packages/core/src/decide/project.ts` (add `decideProjectSetBoard`)
- Modify: `packages/core/src/decide/index.ts:104` (case `project.setBoard`)
- Modify: `packages/core/src/reduce/projects.ts` (reducer `project.boardChanged`)
- Modify: `packages/server/src/db/migrations.ts` (version 18, "project board": `ALTER TABLE projects ADD COLUMN board TEXT;`)
- Modify: `packages/server/src/db/store.ts:50-60,255-264` (`toProject` reads `board` with `json` when it isn't null; `projectColumns.board: ["board", asJson]`)
- Modify: `packages/client-runtime/src/state.ts:178` (case `project.boardChanged`, like `defaultInstanceChanged`)
- Test: `packages/server/src/board.test.ts` (new, uses `createHarness`)
- Test: `packages/client-runtime/src/state.test.ts`

**Interfaces:**

- Consumes `Board` and `boardProblem` from Task 1.
- Produces `decideProjectSetBoard(payload: CommandPayload<"project.setBoard">, read: ReadModel): Decision`. It rejects:
  - `not_found` when the project is missing or removed;
  - `validation_failed` with the problem text when `boardProblem` returns one.

  It accepts `[]` when the board equals the stored one (compare with `JSON.stringify`). Otherwise it emits `project.boardChanged`, with `projectId` on the entry.

- [ ] **Step 1: Write the failing tests** in `server/src/board.test.ts`:
  - `"saves a board and keeps it"`: set a valid board, and `h.engine.read.project(id)?.board` equals it.
  - `"rejects a bad board and changes nothing"`: two chats gives `{status:"rejected", error:{code:"validation_failed"}}`, and the stored board is unchanged.
  - `"an unchanged board emits nothing"`: the second identical set is accepted with no new events.
  - `"unknown project"`: gives `not_found`.

  In `state.test.ts`, applying `project.boardChanged` sets `projects[id].board`.

- [ ] **Step 2: Run** `pnpm --filter @codeforge/server test board` and `pnpm --filter @codeforge/client-runtime test`. Expected: FAIL.

- [ ] **Step 3: Implement** the decider, the reducer, migration 18, the store mapping and the client state case.

- [ ] **Step 4: Run** both test commands. Expected: PASS. Then run `pnpm verify`. Expected: PASS. The reducer coverage check requires a reducer for every event.

- [ ] **Step 5: Commit** `Store the project board: decider, reducer, migration 18, client state`.

### Task 3: Grid math and layouts

**Files:**

- Create: `packages/web/src/board/grid.ts`
- Create: `packages/web/src/board/layouts.ts`
- Test: `packages/web/src/board/grid.test.ts`

**Interfaces:**

- Consumes `Board`, `BoardTile`, `ModuleKind`, `MODULE_SPECS`, `boardProblem` and `BOARD_COLUMNS`/`BOARD_ROWS` from Task 1.
- Produces, in `layouts.ts`:
  - `DEFAULT_BOARD: Board`, as in Global Constraints;
  - `PRESETS: Record<"tiles" | "panes" | "columns", Board>`, the three mockups.

  Each layout holds chat, changes, files, preview and terminal. Tiles is the only preset with usage and gaps. Columns has commands and usage on the left, the chat at columns 3–8, and changes and terminal on the right. All must pass `boardProblem`.
- Produces, in `grid.ts`, functions that are all pure. Each returns a new `Board`, or `null` when the change isn't allowed:
  - `boardOf(saved: Board | null): Board`. Returns `DEFAULT_BOARD` when `saved` is null or `boardProblem(saved)` isn't null.
  - `fits(board, rect: {x,y,w,h}, ignore?: string): boolean`
  - `firstFree(board, size: {w,h}): {x,y} | null` scans rows top to bottom, then columns left to right.
  - `moveTile(board, tileId, to: {x,y}): Board | null`
  - `resizeTile(board, tileId, size: {w,h}): Board | null`. The size is clamped to the tile's minimum and to the grid edge, and fails if it then overlaps.
  - `addModule(board, kind, ids: {tile: string; module: string}): Board | null`. Returns null if the kind is already there and not repeatable. Otherwise the module goes at its default size in `firstFree`. If no spot fits, it's added as the last tab of the largest tile that isn't the chat.
  - `removeModule(board, moduleId): Board | null`. Returns null for the chat. A tile left with no modules is removed.
  - `combine(board, tileId, intoTileId): Board | null`. Returns null if either tile holds the chat. The moved modules are appended as tabs, and the target's size grows to the new minimum if it fits. Otherwise it returns null.
  - `splitOut(board, moduleId, to: {x,y}, ids: {tile: string}): Board | null`. The new tile uses the module's default size, shrunk toward its minimum until it fits.
  - `setActive(board, tileId, index): Board`
  - `readingOrder(board): BoardTile[]` sorts by y, then x.
  - `newId(prefix: "t" | "m"): string`, as `${prefix}_${crypto.randomUUID().slice(0, 8)}`.

- [ ] **Step 1: Write the failing tests** in `grid.test.ts`:
  - each preset and `DEFAULT_BOARD` pass `boardProblem`;
  - `boardOf(null)` and `boardOf(boardWithKind "weather")` both give `DEFAULT_BOARD`;
  - moving the terminal onto the chat gives null; moving it into a free spot moves it;
  - resizing the terminal to 1×1 clamps it to 3×2; growing it past the right edge clamps it to the edge;
  - adding `usage` to `DEFAULT_BOARD` puts it as the last tab of the terminal tile. The default board has no free 3×2 spot, and the terminal (12×4) is the largest tile that isn't the chat. Adding it to the tiles preset puts it in a free spot;
  - adding a second `changes` gives null;
  - removing the chat gives null; removing the only module of a tile removes the tile;
  - combining with the chat tile gives null;
  - `splitOut` of `files` to a free spot makes a new tile and leaves changes and preview in the old one;
  - `readingOrder` of the columns preset starts at the top-left tile.

- [ ] **Step 2: Run** `pnpm --filter @codeforge/web test grid`. Expected: FAIL.

- [ ] **Step 3: Implement** `layouts.ts` and `grid.ts`. Every function checks its result with `boardProblem` and returns null if there's a problem. That keeps one source of truth for the rules.

- [ ] **Step 4: Run** the grid tests. Expected: PASS.

- [ ] **Step 5: Commit** `Board grid math and starting layouts`.

### Task 4: Saving the board from the page

**Files:**

- Create: `packages/web/src/board/useBoard.ts`
- Modify: `packages/web/src/i18n/en.ts`, `es.ts` (key `board.saveFailed`)

**Interfaces:**

- Consumes `boardOf` from Task 3, and `project.setBoard` from Task 1.
- Produces `useBoard(projectId: ProjectId): { board: Board; change(next: Board | null): void; failed: string | null }`. A `null` from a grid function is ignored, so callers can pass the result straight in.
  - Shows the `next` board at once and sends `project.setBoard`.
  - While a save is in flight, it ignores incoming boards from the server.
  - On rejection, it shows the server's board again and sets `failed` to `errorText(code)`.

- [ ] **Step 1: Implement** the hook. Use a `pending` ref holding the board being saved. The shown board is `pending ?? boardOf(project.board)`. Clear `pending` when the command settles.

- [ ] **Step 2: Check** `pnpm typecheck`. Expected: PASS. There's no unit test; this is covered by the e2e test in Task 8 and the browser checks in Tasks 6 and 7.

- [ ] **Step 3: Commit** with Task 5. It isn't used until then, and knip would flag an unused export.

### Task 5: Module registry

**Files:**

- Create: `packages/web/src/board/modules.tsx`
- Modify: `packages/web/src/components/workspace/ProjectActions.tsx` (export `useProjectActions`; add `export function ProjectActionsList(props: { ui: WorkspaceUi; projectId: ProjectId })`. It lists the actions as buttons that run them, using the menu's run path, plus "Add action", which opens the existing `ActionDialog`.)
- Modify: `packages/web/src/components/workspace/TerminalDrawer.tsx` (add prop `docked?: boolean`. When true, it has no close button and ignores `terminalOpen`.)
- Modify: `en.ts`, `es.ts`. Keys:
  - `module.chat`, `module.terminal`, `module.changes`, `module.files`, `module.preview`, `module.usage`, `module.commands`, `module.git`;
  - `module.notAvailable`.

**Interfaces:**

- Consumes `WorkspaceUi` from `components/workspace/context.tsx`, `MODULE_SPECS` and `ModuleKind`.
- Produces:
  - `interface ModuleContext { ui: WorkspaceUi; projectId: ProjectId; instance: InstanceView | undefined; chat: ReactNode; worktreeReady: boolean }`;
  - `interface ModuleDef { kind: ModuleKind; titleKey: MessageKey; scope?: Scope; needsWorktree: boolean; render(ctx: ModuleContext): ReactNode }`;
  - `MODULES: Record<ModuleKind, ModuleDef>`.
- Renders:
  - chat → `ctx.chat`;
  - terminal → lazy `TerminalDrawer` with `docked`;
  - changes → `DiffView`;
  - files → `FileBrowser`;
  - preview → `PreviewPanel` with the thread's `previewUrl`;
  - usage → `LimitMeters` with `instance`;
  - commands → `ProjectActionsList`;
  - git → `GitControls`.
- Scopes: terminal needs `terminal`.
- `needsWorktree` is true for every module except chat and usage. When it's true and the worktree isn't ready, the module shows the existing worktree-pending text.
- Produces `ModuleBody(props: { module: BoardModule; ctx: ModuleContext })`. It renders the def. If the kind is unknown or the scope is missing (from `useCan`), it shows `module.notAvailable` instead.

- [ ] **Step 1: Implement** the registry, `ProjectActionsList` and `docked`. Add the en and es keys.
- [ ] **Step 2: Run** `pnpm verify`. Expected: PASS. knip may flag `ModuleBody` as unused until Task 6. If so, finish Task 6 before committing.
- [ ] **Step 3: Commit** with Task 6.

### Task 6: The board on the thread page

**Files:**

- Create: `packages/web/src/board/Board.tsx`
- Modify: `packages/web/src/components/ThreadPage.tsx:655-905`
- Modify: `packages/web/src/components/workspace/context.tsx`:
  - `WorkspaceUi` loses `panel`, `setPanel`, `terminalOpen` and `toggleTerminal`;
  - it gains `reveal(kind: "changes" | "files" | "preview" | "terminal"): void`.
- Modify: `packages/web/src/styles.css` (`.board`, `.board-tile`, `.board-tabs`, `.board-stacked`)
- Modify: `en.ts`, `es.ts` (`board.drawer.add`, `board.drawer.close`)

**Interfaces:**

- Consumes `useBoard` (Task 4), `MODULES`/`ModuleBody` (Task 5) and `readingOrder` (Task 3).
- Produces `Board(props: { projectId: ProjectId; ctx: ModuleContext; arranging: boolean })`, which renders:
  - a CSS grid of `repeat(12, 1fr)` columns and 12 rows, with tiles placed at `grid-column: x+1 / span w` and `grid-row: y+1 / span h`;
  - a tab strip when a tile has more than one module. Clicking a tab calls `setActive`, which saves.
- Narrow boards: a `ResizeObserver` on the board element switches to `.board-stacked` when it's narrower than 900 px. That view is one column in `readingOrder`, each tile at `h × 64px`, and the board scrolls.
- `reveal(kind)` behaves as follows:
  - If the kind is on the board, it makes its tab active (saved) and adds `.board-tile-flash` for 600 ms.
  - Otherwise, it opens a temporary right drawer (`<aside className="side-panel">`, today's markup) with that module and an "Add to board" button. The button calls `addModule` and closes the drawer.
- `showDiff`, `showTerminal` and `showPreview` keep their signatures and call `reveal`.
- The actions `panel.diff`, `panel.files`, `panel.preview` and `terminal.toggle` call `reveal`. `panel.right` closes the drawer if it's open, and otherwise reveals changes.
- Thread header:
  - `LimitMeters` renders only when no `usage` module is on the board.
  - `GitControls` renders only when no `git` module is on the board.
  - `ProjectActionsMenu` stays.
  - The panel-toggle buttons are removed.
- The `codeforge.panels.*` localStorage code is removed.

- [ ] **Step 1: Implement** `Board.tsx` without arrange mode. Change `ThreadPage` to build `ModuleContext`, with the timeline and composer JSX as `chat`, and render `<Board>` in place of `thread-body`.
- [ ] **Step 2: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 3: Check in the browser** against the dev server (port 4319):
  - a project with no board looks like today: chat on the left, the changes, files and preview tabs on the right, and the terminal along the bottom;
  - "show diff" from a run footer brings Changes forward;
  - at a 700 px wide window, the board stacks.
- [ ] **Step 4: Commit** (Tasks 4–6) `Thread page draws the project board; panels become modules`.

### Task 7: Arrange mode

**Files:**

- Create: `packages/web/src/board/Arrange.tsx`. It holds the grid overlay, ghost, handles, add list and presets menu.
- Create: `packages/web/src/board/pointer.ts`, with pure `cellAt(point: {x,y}, rect: DOMRect): {x,y}`, clamped to the grid.
- Test: `packages/web/src/board/pointer.test.ts`
- Modify: `Board.tsx`, `ThreadPage.tsx` (the Arrange button in the header, when the user has the `run` scope; not shown on stacked boards)
- Modify: `commands/registry.ts`, adding these actions, all with `shortcut: null`:
  - `"board.arrange"` (label `action.arrangeBoard`);
  - `"board.addModule"` (`action.addModule`);
  - `"board.layoutTiles"`, `"board.layoutPanes"`, `"board.layoutColumns"` (`action.boardLayout`, with param `name`);
  - `"board.reset"` (`action.resetBoard`).
- Modify: `en.ts`, `es.ts`. Keys:
  - `board.arrange`, `board.done`, `board.add`, `board.remove`;
  - `board.layouts`, `board.layout.tiles`, `board.layout.panes`, `board.layout.columns`;
  - `board.reset`, `board.replaceConfirm`;
  - `board.moved` (`"{name}, column {x}, row {y}, {w} by {h}"`);
  - `board.noRoom`;
  - the action labels above.

**Interfaces:**

- Consumes everything from Tasks 3, 4 and 6.
- Arrange behavior, as in the spec's "Arrange mode" section:
  - Escape leaves arrange mode.
  - Pointer handlers (`onPointerDown`) are attached only while `arranging` is true.
  - The tile's content is under an overlay that takes the clicks.
- Drag from the handle: the ghost is placed with `cellAt`, keeping the offset of the cell where the drag started. It's red when `fits` is false. On drop, the action depends on where it lands:
  - on another tile's header: `combine`;
  - on free space: `moveTile`;
  - anywhere else: no change.
- Dragging a tab out to free space: `splitOut`.
- Resize corner: `resizeTile`.
- Keyboard (tile focused): the arrow keys call `moveTile` by one cell, and Shift+arrow keys call `resizeTile`. Each result is announced in an `aria-live="polite"` region with `board.moved`. A null result announces `board.noRoom`.
- The Add list shows the kinds not on the board that the user has scope for. Picking one calls `addModule`; a null result shows `board.noRoom`.
- The remove button on each tab calls `removeModule`. The chat has no remove button.
- Presets and reset ask with `window.confirm(t("board.replaceConfirm"))`, then `change(PRESETS[name])` or `change(DEFAULT_BOARD)`.

- [ ] **Step 1: Write the failing test** in `pointer.test.ts`:
  - `cellAt` at the board's top-left gives 0,0;
  - at the bottom-right corner it gives 11,11;
  - past the right edge it clamps to 11;
  - at the middle of a 1200 × 600 rect it gives 6,6.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/web test pointer`. Expected: FAIL.
- [ ] **Step 3: Implement** `pointer.ts`, then `Arrange.tsx` and its wiring in `Board.tsx` and `ThreadPage.tsx`, and register the actions.
- [ ] **Step 4: Run** `pnpm verify`. Expected: PASS.
- [ ] **Step 5: Check in the browser:**
  - enter arrange mode and drag the terminal to a new spot; it snaps;
  - resize it below the minimum; it stops at 3×2;
  - drag Files out of the changes tile, then onto the terminal's header;
  - add usage, then remove it;
  - apply each preset;
  - outside arrange mode, select text in the terminal; nothing moves;
  - reload; the board is the same;
  - open a second thread in the project; it shows the same board.
- [ ] **Step 6: Commit** `Arrange mode: move, resize, tabs, add, remove, starting layouts`.

### Task 8: End-to-end and the record

**Files:**

- Test: `packages/e2e/src/board.test.ts` (new, same setup as `projectActions.test.ts`)
- Modify: `notes/decisions.md` (182 "Module board", which replaces the spec's fixed side panel and drawer, `10-web-ui.md`)
- Modify: `docs/rules-checklist.md` (rows for the board rules → `contracts.test.ts › board`, `server/src/board.test.ts`, `web/src/board/grid.test.ts`, `e2e/src/board.test.ts`)
- Modify: `notes/budgets.md` (new web sizes)

- [ ] **Step 1: Write** `e2e/src/board.test.ts › "a board set by one client reaches another and survives a restart"`:
  - client A sends `project.setBoard`;
  - client B's shell state shows the same board;
  - after restarting the server on the same data directory, a new client sees it.
- [ ] **Step 2: Run** `pnpm --filter @codeforge/e2e test board`. Expected: PASS. Tasks 1–2 already make it work; this pins it over the wire.
- [ ] **Step 3: Run** `pnpm --filter @codeforge/web build`, then `pnpm budgets:web`. Expected: under the ceilings. Record the sizes in `notes/budgets.md`.
- [ ] **Step 4: Write** the decision and the checklist rows. Then run `npx biome check --write docs notes` and `pnpm verify`. Expected: PASS.
- [ ] **Step 5: Commit** `Module board: e2e, decision 182, checklist, budgets`.
