# Module board — design

Status: draft for approval, 2026-12-06.

## Why

The module board is what sets CodeForge apart from other coding-agent apps. Today the thread page
has a fixed layout: the chat, a side panel with three tabs (changes, files, preview), and a terminal
drawer along the bottom. With the board, the area next to the project list becomes a surface that
the user fills with **modules**: boxes that each do one job, small (a usage meter) or large (a
terminal). The user places them where they want, and they snap to a grid.

## Goals

- Each project has one board. Every thread in that project shows the same board. When the user
  switches threads, the modules show the new thread.
- Modules snap to a grid; nothing floats freely. Users can arrange them in three styles, or a mix:
  - **tiles**, with gaps between them, like widgets on a phone home screen;
  - **panes**, covering the whole board with no gaps, like VS Code;
  - **columns**, with the chat in the middle and modules stacked on each side.
- A board has exactly one chat module: the thread the user selected in the project list.
- The first version includes every part that exists today, as modules: chat, terminal, changes,
  files, preview, usage limits, commands (project actions) and git.
- The board is built on a module contract that later modules follow, including, one day, modules
  that other people write.

## Non-goals (this version)

- The context gauge and the build pipeline modules. Each is its own piece of work later:
  - The gauge needs the agents to report how full their context is, which they don't do today.
  - The pipeline first needs a definition of what a pipeline is.
- Modules written by other people, and any sandbox for running outside code.
- More than one chat on a board.
- A different board for each thread.
- Resizing two modules at once by dragging the line between them (pane-style linked edges).
  Modules resize one at a time.

## Anti-goals (would be a failure even if it works)

- Modules that float or overlap freely. Everything sits on whole grid cells.
- A board that moves when the user is only working: selecting text in the terminal or scrolling a
  diff must never drag a module.
- A board that is worse than today's fixed layout for someone who never rearranges anything. A
  project with no saved board looks and works like today.
- A layout that depends on the browser: the same project shows the same board in the desktop app
  and in a browser on another computer.

## Approaches considered

1. **Our own snap grid on CSS Grid (chosen by the user).** Each module's place is four numbers on
   a fixed grid, and CSS Grid draws it. We write dragging, resizing and snapping with pointer
   events, plus keyboard arranging. This adds nothing to download. We control tabs inside a tile,
   gaps and starting layouts, and the board holds no outside code. The cost is that we write the
   collision and resize logic ourselves, with tests.
2. **react-grid-layout.** It's mature and has drag, resize and breakpoints built in, and it's the
   fastest way to get a first version. But it adds about 15–20 KB gzipped against 55 KB of room,
   by default it pulls modules up to close gaps, and tabs inside a tile and keyboard arranging
   would need workarounds. It also gives the main feature another library's feel.
3. **dnd-kit plus our own grid.** The library handles the pointer and keyboard, and we write the
   grid. It saves some work, but adds a dependency we would still have to fit around our grid.

## Decided with the user

- One board per project; all its threads share it.
- One chat per board, following the selected thread.
- All three arranging styles are valid on the same board.
- The first version has the modules that exist today; the context gauge and pipeline come later.
- The approach is our own snap grid (approach 1).

## The design

### Words

- **Board:** the grid that fills the thread page next to the project list.
- **Tile:** a rectangle on the board, in whole cells. A tile holds one module, or several shown
  as tabs.
- **Module:** a kind of box (terminal, changes…) that one or more tiles can show.

### Grid

- The board has 12 columns and 12 rows, and fills the space next to the project list. The board
  itself never scrolls; a module scrolls inside its own tile. Cells stretch with the window. A
  window 1440 px wide gives cells about 100 px wide.
- Each module has a **minimum size** and a **default size** in cells, for example:

  | Module                  | Minimum (columns × rows) | Default |
  | ----------------------- | ------------------------ | ------- |
  | Chat                    | 4×4                      | 6×12    |
  | Terminal                | 3×2                      | 6×4     |
  | Changes, files, preview | 3×3                      | 6×8     |
  | Usage limits            | 2×1                      | 3×2     |
  | Commands                | 2×2                      | 3×4     |
  | Git                     | 2×1                      | 3×2     |

- Tiles never overlap. Gaps are allowed.
- **Narrow windows:** below 900 px of board width, tiles stack in one column, in reading order
  (top to bottom, then left to right), each at its default height, and the board scrolls.
  Arranging is turned off there. This applies to phones and to a narrow desktop window.

### Arrange mode

- An **Arrange** button in the thread header turns arrange mode on and off. It's also in the
  command registry, with `Escape` to leave.
- Outside arrange mode, tiles can't be moved; modules work normally.
- In arrange mode:
  - grid dots show;
  - each tile shows a drag handle in its header, a resize corner, and a remove button;
  - the modules inside still render, but don't take clicks.
- **Move:** drag a tile by its handle. A ghost outline snaps to cells under the pointer and turns
  red where the tile can't fit. Dropping on a free spot moves the tile. Dropping where it doesn't
  fit puts it back.
- **Combine as tabs:** dropping a tile on another tile's header adds its modules as tabs there.
  Dragging a tab out of a header onto free space makes it a tile of its own, at the module's
  default size (or the largest size that fits there).
- **Resize:** drag the corner. It snaps to whole cells, stops at neighbors and the board edge, and
  can't go below the module's minimum size.
- **Keyboard:** the focused tile moves with the arrow keys and resizes with Shift+arrow keys, one
  cell at a time. Each change is announced, for example "Terminal, column 7, row 9, 6 by 4".
- **Add module:** a button opens a list of the modules the user can add. Picking one places it at
  its default size in the first free spot, scanning row by row. If none fits, it's added as a tab
  on the largest tile.
- **Remove:** removes the tile or the tab. The chat can't be removed.
- **Starting layouts:** a menu that applies "Tiles", "Panes" or "Columns" (the three mockups),
  plus "Reset to default". It asks for confirmation, because it replaces the current board.
- Each change saves at once (see Saving). There's no separate Save button.

### Rules

- Exactly one chat tile per board. The chat doesn't take tabs; it's always alone in its tile.
- In this version every module appears at most once per board. The contract has a `repeatable`
  flag for later modules; none of the first ones use it. The terminal module already holds several
  terminals as tabs of its own, as the drawer does today.
- If a user lacks the scope a module needs, the module isn't offered and its tile shows a short
  "not available" line instead of hiding. That way the board looks the same for everyone. The
  terminal needs `terminal`, and the file browser's editing needs `files-write`.

### The first modules

| Module       | From today's code                  | Notes                                                                                        |
| ------------ | ---------------------------------- | -------------------------------------------------------------------------------------------- |
| Chat         | `ThreadPage` timeline and composer | The thread header (title, menu) stays above the board, outside it                            |
| Terminal     | `TerminalDrawer` / `TerminalPane`  | The drawer's contents in a tile: the thread's terminals as tabs, and the new-terminal button |
| Changes      | `DiffView`                         |                                                                                              |
| Files        | `FileBrowser`                      |                                                                                              |
| Preview      | `PreviewPanel`                     |                                                                                              |
| Usage limits | `LimitMeters` in `UsageLimits.tsx` | Shows the limits of the thread's account                                                     |
| Commands     | `ProjectActions`                   | The project's actions as buttons; running one opens its output in a terminal tile            |
| Git          | `GitControls`                      | Branch, ahead and behind, commit and push; moves off the header                              |

**Things that today "open a panel".** "Show diff", "show terminal output" and "open preview" come
from run footers, notices and agent tools. They:

- bring that module's tab forward if it's on the board, and briefly highlight its tile;
- open it in a temporary drawer on the right (today's side panel) if it isn't on the board. The
  drawer has an "Add to board" button and doesn't change the board on its own.

### Default board

A project with no saved board uses a default that matches today's layout:

- the chat on the left, 7 columns wide, 8 rows tall;
- a tile on the right, 5 × 8, with Changes, Files and Preview as tabs;
- a terminal along the bottom, 12 × 4.

Usage limits and Git sit in the thread header as they do today, until the user adds them to the
board. The header keeps `LimitMeters` and `GitControls` only while those modules aren't on the
board, so they never show twice.

### Saving

- The board belongs to the project and is stored on the server. It goes through the event log
  like the project's default account:
  - command `project.setBoard { projectId, board }`, scope `run` (like `projectAction.reorder`:
    it changes how things look, not what runs);
  - event `project.boardChanged { projectId, board }`;
  - a reducer that writes a new `board` JSON column on `projects`, in a new numbered migration;
  - `ProjectView.board: Board | null`, where null means the default board;
  - client state in `client-runtime/src/state.ts`.
- The decider checks the board: tiles inside the grid, no overlaps, exactly one chat, each
  module at most once, sizes at least the minimums, and known module kinds. A board that fails
  is rejected with `validation_failed`.
- The page saves after each drop, resize, add or remove. While the command is in flight, the page
  shows the new board already. If the command is rejected, the page goes back to the server's
  board and says why.
- Two devices editing the same board: the last change wins. Both pages follow the server's board
  through the normal event stream.
- Board data, in contracts:

  ```ts
  ModuleKind = "chat" | "terminal" | "changes" | "files" | "preview" | "usage" | "commands" | "git"
  BoardModule = { id: string /* unique in the board */, kind: ModuleKind }
  BoardTile  = { id: string, x: 0..11, y: 0..11, w: 1..12, h: 1..12,
                 modules: BoardModule[] /* 1+; tabs in order */, active: number }
  Board      = { version: 1, tiles: BoardTile[] /* at most 40 */ }
  ```

  Which tab is showing (`active`) is saved with the board. That keeps it simple. The cost is that
  switching tabs is also a save.

### Module contract (web)

A registry in `web/src/board/modules.ts`, one entry per kind:

```ts
interface ModuleDef {
  kind: ModuleKind;
  titleKey: string; // i18n key for the tab and the add list
  min: { w: number; h: number };
  size: { w: number; h: number }; // default
  repeatable: boolean;
  scope?: Scope; // needed to use it
  render(props: { ui: WorkspaceUi; module: BoardModule }): ReactNode;
}
```

New modules (the gauge, the pipeline, someday outside ones) are added as new entries; the board
never needs to change for them.

### Where the code goes

- `contracts`: the `Board` schemas, `ModuleKind`, the command and the event.
- `core`: `decideProjectSetBoard` with the checks above, and the reducer.
- `server`: the migration and the store column.
- `client-runtime`: the `state.ts` handling.
- `web/src/board/`:
  - the grid math, pure functions with unit tests: fits, first free spot, move, resize, combine,
    split, stacking for narrow widths;
  - `Board.tsx`, the rendering, pointer and keyboard handling;
  - `modules.ts`, the registry;
  - the starting layouts.
- `ThreadPage.tsx` gives way to the board. Its tab buttons and terminal drawer are removed;
  `WorkspaceUi` loses `panel`/`setPanel`/`terminalOpen`. The "open X" calls keep their names and
  follow the rules above.
- Commands registered for the palette (S71): toggle arrange mode, add module, the starting
  layouts, reset board.
- Every new string goes in `en.ts` and `es.ts`.
- A decision in `notes/decisions.md` (the board replaces the spec's fixed side panel and drawer,
  `10-web-ui.md`), and rule → test rows in `docs/rules-checklist.md`.

### Testing

- Grid math: unit tests for each operation, including edges, minimums, the "no fit" case and
  narrow stacking.
- Decider: each rejection, and that an unchanged board emits nothing.
- Web: an e2e that opens arrange mode, adds usage limits, moves and resizes it by keyboard, reloads,
  and finds the same board. It also checks that a second thread in the project shows the same
  board.
- Budgets: `pnpm budgets:web` stays under its ceilings (the board should add a few KB).

## Calls made while reviewing (not discussed with the user)

- The board is on thread pages only. Home, settings and schedules keep their own pages.
- Today's per-thread panel memory in the browser (`codeforge.panels.<threadId>`) goes away. The
  board replaces it.
- Users without the `run` scope see the board but get no Arrange button.
- One terminal module per board. Today's drawer already shows a thread's terminals as tabs, so a
  second terminal tile would show the same terminals twice. It's a single module that keeps its own
  tabs.

## Left to the builder

- Exact drag visuals: ghost style, highlight color and animation timing.
- Styling inside each tile: the module header and tab strip, following the current theme tokens.
- The exact cells of the three starting layouts, close to the mockups.
