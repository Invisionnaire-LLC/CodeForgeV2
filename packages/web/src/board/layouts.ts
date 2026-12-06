import type { Board, BoardTile } from "@codeforge/contracts";

function tile(
  id: string,
  kinds: readonly string[],
  [x, y, w, h]: readonly [number, number, number, number],
): BoardTile {
  return { id, x, y, w, h, modules: kinds.map((kind) => ({ id: `m_${kind}`, kind })), active: 0 };
}

/** Today's layout: chat on the left, the workspace tabs on the right, the terminal below. */
export const DEFAULT_BOARD: Board = {
  version: 1,
  tiles: [
    tile("t_chat", ["chat"], [0, 0, 7, 8]),
    tile("t_work", ["changes", "files", "preview"], [7, 0, 5, 8]),
    tile("t_terminal", ["terminal"], [0, 8, 12, 4]),
  ],
};

/** The starting layouts arrange mode offers (decision 182). */
export const PRESETS: Readonly<Record<"tiles" | "panes" | "columns", Board>> = {
  // Widgets with room left over.
  tiles: {
    version: 1,
    tiles: [
      tile("t_chat", ["chat"], [0, 0, 6, 12]),
      tile("t_work", ["changes", "files", "preview"], [6, 0, 6, 6]),
      tile("t_usage", ["usage"], [6, 6, 2, 2]),
      tile("t_context", ["context"], [8, 6, 2, 2]),
      tile("t_terminal", ["terminal"], [6, 8, 6, 4]),
    ],
  },
  // Every cell covered, like an editor.
  panes: DEFAULT_BOARD,
  // The chat in the middle, modules stacked on each side.
  columns: {
    version: 1,
    tiles: [
      tile("t_commands", ["commands"], [0, 0, 3, 8]),
      tile("t_usage", ["usage"], [0, 8, 3, 2]),
      tile("t_context", ["context"], [0, 10, 3, 2]),
      tile("t_chat", ["chat"], [3, 0, 6, 12]),
      tile("t_work", ["changes", "files", "preview"], [9, 0, 3, 7]),
      tile("t_terminal", ["terminal"], [9, 7, 3, 5]),
    ],
  },
};
