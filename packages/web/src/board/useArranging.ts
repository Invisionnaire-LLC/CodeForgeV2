import { create } from "zustand";

/**
 * Whether the open thread's board is in arrange mode. It lives outside the thread page so the top
 * bar's Edit layout button can show it (decision 204); the thread page turns it off when it goes.
 */
export const useArranging = create<{ on: boolean; set(on: boolean): void }>((set) => ({
  on: false,
  set: (on) => set({ on }),
}));
