import { create } from "zustand";

const RUN_USAGE = "codeforge.runUsageHidden";

interface DisplayPrefs {
  /** Tokens, cost and time under each reply; this device's choice, shown unless turned off. */
  runUsage: boolean;
  setRunUsage(shown: boolean): void;
}

/** What this device shows in the timeline (decision 212). */
export const useDisplayPrefs = create<DisplayPrefs>((set) => ({
  runUsage: typeof localStorage === "undefined" || localStorage.getItem(RUN_USAGE) !== "1",
  setRunUsage(shown) {
    localStorage.setItem(RUN_USAGE, shown ? "0" : "1");
    set({ runUsage: shown });
  },
}));
