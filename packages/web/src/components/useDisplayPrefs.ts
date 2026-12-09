import { create } from "zustand";
import { parseRowIcons, type RowIconChoice, type RowIconSlot } from "./rowIcons.ts";
import { sidebarWidth } from "./sidebarWidth.ts";

const RUN_USAGE = "codeforge.runUsageHidden";
const DEBUG = "codeforge.debug";
const TOOL_CALLS = "codeforge.toolCallsFolded";
const SETTLED_SHELF = "codeforge.settledShelf";
const SIDEBAR_WIDTH = "codeforge.sidebarWidth";
const SIDEBAR_RAIL = "codeforge.sidebarRail";
const ROW_ICONS = "codeforge.rowIcons";

interface DisplayPrefs {
  /** Tokens, cost and time under each reply; this device's choice, shown unless turned off. */
  runUsage: boolean;
  setRunUsage(shown: boolean): void;
  /** Debug mode: each run's details under it (decision 213). Off unless turned on. */
  debug: boolean;
  setDebug(on: boolean): void;
  /**
   * Tool calls stay listed after they finish (decision 223). Turned off, a finished run of them
   * folds into one line. Expanded unless turned off.
   */
  toolCallsOpen: boolean;
  setToolCallsOpen(open: boolean): void;
  /** The Settled shelf at the sidebar's foot is open (decision 224); it starts closed. */
  settledOpen: boolean;
  setSettledOpen(open: boolean): void;
  /** The fixed sidebar's width in pixels, set by dragging its edge (decision 219). */
  sidebarWidth: number;
  setSidebarWidth(px: number): void;
  /** The fixed sidebar folded to a rail of icons (decision 220). Open unless folded. */
  sidebarRail: boolean;
  setSidebarRail(on: boolean): void;
  /** The timeline rows' icons this device changed (decision 257); the rest wear the default. */
  rowIcons: Partial<Record<RowIconSlot, RowIconChoice>>;
  /** Null puts the slot back to its default. */
  setRowIcon(slot: RowIconSlot, choice: RowIconChoice | null): void;
}

/** What this device shows, and how: kept in the browser like the theme (decision 212). */
export const useDisplayPrefs = create<DisplayPrefs>((set) => ({
  runUsage: typeof localStorage === "undefined" || localStorage.getItem(RUN_USAGE) !== "1",
  setRunUsage(shown) {
    localStorage.setItem(RUN_USAGE, shown ? "0" : "1");
    set({ runUsage: shown });
  },
  debug: typeof localStorage !== "undefined" && localStorage.getItem(DEBUG) === "1",
  setDebug(on) {
    localStorage.setItem(DEBUG, on ? "1" : "0");
    set({ debug: on });
  },
  toolCallsOpen: typeof localStorage === "undefined" || localStorage.getItem(TOOL_CALLS) !== "1",
  setToolCallsOpen(open) {
    localStorage.setItem(TOOL_CALLS, open ? "0" : "1");
    set({ toolCallsOpen: open });
  },
  settledOpen: typeof localStorage !== "undefined" && localStorage.getItem(SETTLED_SHELF) === "1",
  setSettledOpen(open) {
    localStorage.setItem(SETTLED_SHELF, open ? "1" : "0");
    set({ settledOpen: open });
  },
  sidebarWidth: sidebarWidth(
    typeof localStorage === "undefined" ? null : localStorage.getItem(SIDEBAR_WIDTH),
  ),
  setSidebarWidth(px) {
    const width = sidebarWidth(px);
    localStorage.setItem(SIDEBAR_WIDTH, String(width));
    set({ sidebarWidth: width });
  },
  sidebarRail: typeof localStorage !== "undefined" && localStorage.getItem(SIDEBAR_RAIL) === "1",
  setSidebarRail(on) {
    localStorage.setItem(SIDEBAR_RAIL, on ? "1" : "0");
    set({ sidebarRail: on });
  },
  rowIcons: parseRowIcons(
    typeof localStorage === "undefined" ? null : localStorage.getItem(ROW_ICONS),
  ),
  setRowIcon(slot, choice) {
    set((state) => {
      const rowIcons = { ...state.rowIcons };
      if (choice === null) delete rowIcons[slot];
      else rowIcons[slot] = choice;
      localStorage.setItem(ROW_ICONS, JSON.stringify(rowIcons));
      return { rowIcons };
    });
  },
}));
