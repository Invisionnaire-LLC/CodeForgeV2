import { BUILTIN_THEME_IDS, type CommandPayload } from "@codeforge/contracts";
import { accept, type Decision, reject } from "../commands.ts";
import type { ReadModel } from "../ports.ts";

/** At most this many installed themes (10, themes: limits). */
const MAX_THEMES = 64;

/** Installs a theme for every client; the same id replaces the installed one (10). */
export function decideThemeInstall(
  payload: CommandPayload<"theme.install">,
  read: ReadModel,
): Decision {
  const { theme } = payload;
  if (!theme.light && !theme.dark) {
    return reject("validation_failed", "A theme needs colors for light or dark mode.");
  }
  if ((BUILTIN_THEME_IDS as readonly string[]).includes(theme.id)) {
    return reject("validation_failed", "That id belongs to a built-in theme.");
  }
  const installed = read.themes();
  if (!installed.some((t) => t.id === theme.id) && installed.length >= MAX_THEMES) {
    return reject("validation_failed", `At most ${MAX_THEMES} themes can be installed.`);
  }
  return accept([{ event: { type: "theme.installed", payload: { theme } } }]);
}

export function decideThemeUninstall(
  payload: CommandPayload<"theme.uninstall">,
  read: ReadModel,
): Decision {
  if (!read.themes().some((t) => t.id === payload.themeId)) {
    return reject("not_found", "No such theme.");
  }
  return accept([{ event: { type: "theme.uninstalled", payload: { themeId: payload.themeId } } }]);
}
