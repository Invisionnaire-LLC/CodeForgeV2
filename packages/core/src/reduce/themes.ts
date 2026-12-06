import type { Reducer } from "./index.ts";

export const themeReducers: {
  "theme.installed": Reducer<"theme.installed">;
  "theme.uninstalled": Reducer<"theme.uninstalled">;
} = {
  "theme.installed": ({ theme }, { write }) => {
    write.putTheme(theme);
  },
  "theme.uninstalled": ({ themeId }, { write }) => {
    write.deleteTheme(themeId);
  },
};
