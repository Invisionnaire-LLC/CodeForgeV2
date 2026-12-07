import { create } from "zustand";
import { sidebarWidth } from "./sidebarWidth.ts";

const RUN_USAGE = "codeforge.runUsageHidden";
const DEBUG = "codeforge.debug";
const SIDEBAR_WIDTH = "codeforge.sidebarWidth";
const SIDEBAR_RAIL = "codeforge.sidebarRail";

interface DisplayPrefs {
  /** Tokens, cost and time under each reply; this device's choice, shown unless turned off. */
  runUsage: boolean;
  setRunUsage(shown: boolean): void;
  /** Debug mode: each run's details under it (decision 213). Off unless turned on. */
  debug: boolean;
  setDebug(on: boolean): void;
  /** The fixed sidebar's width in pixels, set by dragging its edge (decision 219). */
  sidebarWidth: number;
  setSidebarWidth(px: number): void;
  /** The fixed sidebar folded to a rail of icons (decision 220). Open unless folded. */
  sidebarRail: boolean;
  setSidebarRail(on: boolean): void;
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
}));
