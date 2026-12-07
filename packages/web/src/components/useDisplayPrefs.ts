import { create } from "zustand";

const RUN_USAGE = "codeforge.runUsageHidden";
const DEBUG = "codeforge.debug";

interface DisplayPrefs {
  /** Tokens, cost and time under each reply; this device's choice, shown unless turned off. */
  runUsage: boolean;
  setRunUsage(shown: boolean): void;
  /** Debug mode: each run's details under it (decision 213). Off unless turned on. */
  debug: boolean;
  setDebug(on: boolean): void;
}

/** What this device shows in the timeline (decision 212). */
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
}));
