import type { Board, BoardTile } from "@codeforge/contracts";

function tile(
  id: string,
  kinds: readonly string[],
  [x, y, w, h]: readonly [number, number, number, number],
): BoardTile {
  return { id, x, y, w, h, modules: kinds.map((kind) => ({ id: `m_${kind}`, kind })), active: 0 };
}

/**
 * The projects list on the left, then the chat, the workspace tabs on the right and the terminal
 * below (decisions 182, 191).
 */
export const DEFAULT_BOARD: Board = {
  version: 1,
  tiles: [
    tile("t_projects", ["projects"], [0, 0, 3, 12]),
    tile("t_chat", ["chat"], [3, 0, 5, 8]),
    tile("t_work", ["changes", "files", "preview"], [8, 0, 4, 8]),
    tile("t_terminal", ["terminal"], [3, 8, 9, 4]),
  ],
};

/** The starting layouts arrange mode offers (decision 182). */
export const PRESETS: Readonly<Record<"tiles" | "panes" | "columns", Board>> = {
  // Widgets with room left over.
  tiles: {
    version: 1,
    tiles: [
      tile("t_projects", ["projects"], [0, 0, 3, 12]),
      tile("t_chat", ["chat"], [3, 0, 5, 12]),
      tile("t_work", ["changes", "files", "preview"], [8, 0, 4, 6]),
      tile("t_usage", ["usage"], [8, 6, 2, 2]),
      tile("t_context", ["context"], [10, 6, 2, 2]),
      tile("t_terminal", ["terminal"], [8, 8, 4, 4]),
    ],
  },
  // Every cell covered, like an editor.
  panes: DEFAULT_BOARD,
  // The chat in the middle, modules stacked on each side.
  columns: {
    version: 1,
    tiles: [
      tile("t_projects", ["projects"], [0, 0, 3, 8]),
      tile("t_commands", ["commands"], [0, 8, 3, 4]),
      tile("t_chat", ["chat"], [3, 0, 6, 12]),
      tile("t_work", ["changes", "files", "preview"], [9, 0, 3, 6]),
      tile("t_terminal", ["terminal"], [9, 6, 3, 4]),
      tile("t_usage", ["usage"], [9, 10, 3, 1]),
      tile("t_context", ["context"], [9, 11, 3, 1]),
    ],
  },
};
