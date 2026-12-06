import { create } from "zustand";
import { SIDES, type Side } from "./sides.ts";

/** Left keeps the key the sidebar toggle always used, so a hidden sidebar stays hidden. */
const KEYS: Record<Side, string> = {
  left: "codeforge.sidebarHidden",
  bottom: "codeforge.bottomHidden",
  right: "codeforge.rightHidden",
};

function load(): Record<Side, boolean> {
  const hidden: Record<Side, boolean> = { left: false, bottom: false, right: false };
  if (typeof localStorage === "undefined") return hidden;
  for (const side of SIDES) hidden[side] = localStorage.getItem(KEYS[side]) === "1";
  return hidden;
}

interface SidesState {
  /** The sides this device hides (decision 194). Left is also the app's fixed sidebar. */
  hidden: Record<Side, boolean>;
  toggle(side: Side): void;
  show(side: Side): void;
}

export const useSides = create<SidesState>((set, get) => {
  const put = (side: Side, value: boolean) => {
    localStorage.setItem(KEYS[side], value ? "1" : "0");
    set({ hidden: { ...get().hidden, [side]: value } });
  };
  return {
    hidden: load(),
    toggle: (side) => put(side, !get().hidden[side]),
    show(side) {
      if (get().hidden[side]) put(side, false);
    },
  };
});
