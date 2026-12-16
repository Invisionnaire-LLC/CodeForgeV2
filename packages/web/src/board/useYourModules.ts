import { create } from "zustand";

/** Whether the list of modules made in CodeForge is open, from Arrange or the palette. */
export const useYourModules = create<{ open: boolean; set(open: boolean): void }>((set) => ({
  open: false,
  set: (open) => set({ open }),
}));
