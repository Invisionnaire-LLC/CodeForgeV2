import { create } from "zustand";

/**
 * The place in the top bar where the open page says what it is: a thread shows its project and
 * title there, like a breadcrumb (decision 208). The shell sets the element; a page portals into it.
 */
export const useTopbarSlot = create<{ el: HTMLElement | null; set(el: HTMLElement | null): void }>(
  (set) => ({
    el: null,
    set: (el) => set({ el }),
  }),
);
