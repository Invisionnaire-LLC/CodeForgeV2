import { create } from "zustand";

/**
 * The place in the top bar for the open page's own controls: a thread puts Settle and the usage
 * meters there (its project and title sit in the chat tile's title bar, decision 217). The shell
 * sets the element; a page portals into it.
 */
export const useTopbarSlot = create<{
  el: HTMLElement | null;
  set(el: HTMLElement | null): void;
  /** Beside Arrange and Settings: the sidebar puts Usage and the new-thread account there. */
  tools: HTMLElement | null;
  setTools(el: HTMLElement | null): void;
}>((set) => ({
  el: null,
  set: (el) => set({ el }),
  tools: null,
  setTools: (tools) => set({ tools }),
}));
