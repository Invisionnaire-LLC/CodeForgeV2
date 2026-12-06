import type { Reducer } from "./index.ts";

export const themeReducers: {
  "theme.installed": Reducer<"theme.installed">;
  "theme.uninstalled": Reducer<"theme.uninstalled">;
  "board.changed": Reducer<"board.changed">;
} = {
  "theme.installed": ({ theme }, { write }) => {
    write.putTheme(theme);
  },
  "theme.uninstalled": ({ themeId }, { write }) => {
    write.deleteTheme(themeId);
  },
  // Shared by every client, like themes (decision 190).
  "board.changed": ({ board }, { write }) => {
    write.putBoard(board);
  },
};
