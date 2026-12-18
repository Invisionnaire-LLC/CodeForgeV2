import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { MessageKey } from "../i18n/en.ts";
import { normalizeShortcut } from "./keys.ts";

/**
 * Every bindable action, with its default shortcut (14, default keybindings). One registry drives
 * the palette, the shortcuts and the keybindings screen (10): components register a handler while
 * the action is available, so the palette offers exactly what the screen does.
 */
export const ACTIONS = {
  "palette.open": { label: "action.palette", shortcut: "Mod+K" },
  "thread.new": { label: "action.newThread", shortcut: "Mod+N" },
  "thread.newNoProject": { label: "sidebar.newThreadNoProject", shortcut: null },
  "run.stop": { label: "action.stop", shortcut: "Mod+." },
  "run.steerQueued": { label: "action.steerQueued", shortcut: null },
  "run.retry": { label: "action.retry", shortcut: null },
  "run.retryOnAccount": { label: "action.retryOnAccount", shortcut: null },
  "run.copyReply": { label: "action.copyReply", shortcut: null },
  "run.editLastMessage": { label: "action.editLastMessage", shortcut: null },
  "view.runUsage": { label: "action.toggleRunUsage", shortcut: null },
  "view.debug": { label: "action.toggleDebug", shortcut: null },
  "view.toolCalls": { label: "action.toggleToolCalls", shortcut: null },
  "view.sidebarRail": { label: "action.toggleSidebarRail", shortcut: null },
  "panel.left": { label: "action.toggleSidebar", shortcut: "Mod+B" },
  "panel.right": { label: "action.togglePanel", shortcut: "Mod+Alt+B" },
  "panel.bottom": { label: "action.toggleBottom", shortcut: "Mod+J" },
  "terminal.toggle": { label: "action.toggleTerminal", shortcut: "Mod+`" },
  "panel.diff": { label: "action.openDiff", shortcut: "Mod+Shift+D" },
  "panel.files": { label: "action.openFiles", shortcut: "Mod+Shift+E" },
  "panel.preview": { label: "action.openPreview", shortcut: null },
  "preview.maximize": { label: "action.maximizePreview", shortcut: null },
  "preview.close": { label: "preview.close", shortcut: null },
  "threads.search": { label: "action.searchThreads", shortcut: "Mod+Shift+F" },
  "thread.previous": { label: "action.previousThread", shortcut: "Mod+[" },
  "thread.next": { label: "action.nextThread", shortcut: "Mod+]" },
  "composer.focus": { label: "action.focusComposer", shortcut: "Mod+L" },
  "composer.mention": { label: "action.mentionFile", shortcut: null },
  "composer.skill": { label: "action.useSkill", shortcut: null },
  "settings.open": { label: "action.settings", shortcut: "Mod+," },
  "settings.accounts": { label: "action.accounts", shortcut: null },
  "account.view": { label: "action.viewAccount", shortcut: null },
  "account.toggleConnectors": { label: "action.toggleConnectors", shortcut: null },
  "account.allModelsOn": { label: "action.allModelsOn", shortcut: null },
  "account.allModelsOff": { label: "action.allModelsOff", shortcut: null },
  "account.addClaude": { label: "accounts.addClaude", shortcut: null },
  "usage.open": { label: "limits.label", shortcut: "Mod+U" },
  "usage.refresh": { label: "action.refreshUsage", shortcut: null },
  "settings.devices": { label: "action.devices", shortcut: null },
  "settings.keybindings": { label: "action.keybindings", shortcut: null },
  "settings.appearance": { label: "action.appearance", shortcut: null },
  "settings.threads": { label: "action.threadSettings", shortcut: null },
  "onboarding.open": { label: "action.onboarding", shortcut: null },
  "schedules.open": { label: "action.schedules", shortcut: null },
  "schedules.new": { label: "action.newSchedule", shortcut: null },
  "project.add": { label: "action.addProject", shortcut: null },
  "project.settings": { label: "action.projectSettings", shortcut: null },
  "project.rename": { label: "action.renameProject", shortcut: null },
  "thread.pin": { label: "action.pin", shortcut: null },
  "thread.settle": { label: "action.settle", shortcut: "Mod+Shift+S" },
  "thread.rename": { label: "action.rename", shortcut: null },
  "thread.regenerateTitle": { label: "action.regenerateTitle", shortcut: null },
  "thread.delete": { label: "thread.delete", shortcut: null },
  "threads.clearSettled": { label: "sidebar.clearSettled", shortcut: null },
  "threads.deleteSettled": { label: "sidebar.deleteSettled", shortcut: null },
  "thread.promote": { label: "thread.promote", shortcut: null },
  "thread.move": { label: "action.moveThread", shortcut: null },
  "git.commit": { label: "action.commit", shortcut: null },
  "git.push": { label: "action.push", shortcut: null },
  "git.branches": { label: "action.branches", shortcut: null },
  "git.newBranch": { label: "action.newBranch", shortcut: null },
  "git.fetch": { label: "action.fetch", shortcut: null },
  "git.pr": { label: "action.pullRequest", shortcut: null },
  "actions.open": { label: "action.projectActions", shortcut: null },
  "notifications.enable": { label: "action.notifications", shortcut: null },
  "theme.pick": { label: "action.theme", shortcut: null },
  "theme.new": { label: "theme.new", shortcut: null },
  "theme.toggleEffects": { label: "themeEffects.label", shortcut: null },
  "themes.connectClaudeDesktop": { label: "themeShare.connectAction", shortcut: null },
  "board.arrange": { label: "action.arrangeBoard", shortcut: null },
  "board.addModule": { label: "action.addModule", shortcut: null },
  "board.layoutTiles": { label: "action.boardTiles", shortcut: null },
  "board.layoutPanes": { label: "action.boardPanes", shortcut: null },
  "board.layoutColumns": { label: "action.boardColumns", shortcut: null },
  "board.reset": { label: "action.resetBoard", shortcut: null },
  "board.yourModules": { label: "action.yourModules", shortcut: null },
  "artifact.open": { label: "action.openArtifact", shortcut: null },
  "artifact.maximize": { label: "action.maximizeArtifact", shortcut: null },
  "artifact.copy": { label: "action.copyArtifact", shortcut: null },
  "artifact.download": { label: "action.downloadArtifact", shortcut: null },
  "artifact.close": { label: "artifact.close", shortcut: null },
  "subagents.clear": { label: "action.clearSubagents", shortcut: null },
  "todo.add": { label: "action.addTodo", shortcut: null },
  "todo.search": { label: "action.searchTodo", shortcut: null },
  "todo.hideDone": { label: "action.hideDoneTodo", shortcut: null },
  "todo.openFile": { label: "action.openTodoFile", shortcut: null },
  ...Object.fromEntries(
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [
      `thread.jump${n}`,
      { label: "action.jumpThread", shortcut: `Mod+${n}`, params: { n } },
    ]),
  ),
} as unknown as Record<
  string,
  { label: MessageKey; shortcut: string | null; params?: Record<string, string | number> }
>;

export type ActionId = string;

export interface RegisteredAction {
  id: ActionId;
  run(): void;
  /** Shown in the palette; a catalog action's own label when absent. */
  label?: string;
  /** Extra text the palette search matches (a project action's command). */
  keywords?: string;
}

const OVERRIDES_KEY = "codeforge.keybindings";

function loadOverrides(): Record<string, string | null> {
  try {
    return JSON.parse(localStorage.getItem(OVERRIDES_KEY) ?? "{}") as Record<string, string | null>;
  } catch {
    return {};
  }
}

interface RegistryState {
  /** Handlers by action id; the latest registration wins. */
  handlers: Record<ActionId, RegisteredAction[]>;
  /** This client's bindings over the defaults; null unbinds (14, client settings). */
  overrides: Record<ActionId, string | null>;
  paletteOpen: boolean;
  setPaletteOpen(open: boolean): void;
  setOverride(id: ActionId, shortcut: string | null | undefined): void;
  register(action: RegisteredAction): () => void;
}

export const useRegistry = create<RegistryState>((set) => ({
  handlers: {},
  overrides: typeof localStorage === "undefined" ? {} : loadOverrides(),
  paletteOpen: false,
  setPaletteOpen: (open) => set({ paletteOpen: open }),
  setOverride(id, shortcut) {
    set((s) => {
      const overrides = { ...s.overrides };
      if (shortcut === undefined) delete overrides[id];
      else overrides[id] = shortcut === null ? null : (normalizeShortcut(shortcut) ?? shortcut);
      localStorage.setItem(OVERRIDES_KEY, JSON.stringify(overrides));
      return { overrides };
    });
  },
  register(action) {
    set((s) => ({
      handlers: { ...s.handlers, [action.id]: [...(s.handlers[action.id] ?? []), action] },
    }));
    return () =>
      set((s) => {
        const list = (s.handlers[action.id] ?? []).filter((a) => a !== action);
        const handlers = { ...s.handlers };
        if (list.length > 0) handlers[action.id] = list;
        else delete handlers[action.id];
        return { handlers };
      });
  },
}));

/** The binding in effect: the override, else the default; null when unbound. */
export function bindingOf(id: ActionId, overrides: Record<ActionId, string | null>): string | null {
  if (id in overrides) return overrides[id] ?? null;
  const fallback = ACTIONS[id]?.shortcut ?? null;
  return fallback ? normalizeShortcut(fallback) : null;
}

/** Bindings used by more than one action, for the keybindings screen (10). */
export function conflicts(overrides: Record<ActionId, string | null>): Record<string, ActionId[]> {
  const byKey: Record<string, ActionId[]> = {};
  for (const id of Object.keys(ACTIONS)) {
    const key = bindingOf(id, overrides);
    if (key) byKey[key] = [...(byKey[key] ?? []), id];
  }
  return Object.fromEntries(Object.entries(byKey).filter(([, ids]) => ids.length > 1));
}

/**
 * Offers an action while the component is mounted and `enabled` holds, the same condition its
 * button uses (S71). The handler may change between renders.
 */
export function useAction(
  id: ActionId,
  run: () => void,
  options: { enabled?: boolean; label?: string; keywords?: string } = {},
) {
  const latest = useRef(run);
  latest.current = run;
  const enabled = options.enabled ?? true;
  const { label, keywords } = options;
  useEffect(() => {
    if (!enabled) return;
    return useRegistry.getState().register({
      id,
      run: () => latest.current(),
      ...(label ? { label } : {}),
      ...(keywords ? { keywords } : {}),
    });
  }, [id, enabled, label, keywords]);
}
