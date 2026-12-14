import { create } from "zustand";
import type { SettingsPath } from "./settingsIndex.ts";

/** Where the Settings window stands: a page, one account's page, and a setting to show. */
export interface SettingsTarget {
  page: SettingsPath;
  /** On the Accounts page, the one account whose own page is open (decision 297). */
  account?: string;
  /** A setting's row `id`, scrolled into view and flashed when the page opens (decision 296). */
  anchor?: string;
}

/**
 * Settings open in a window over the page you are on, not as a page of their own (decision 324):
 * this is where that window stands, and closing it leaves the page as it was.
 */
export const useSettingsDialog = create<{
  at: SettingsTarget | null;
  open(target: SettingsTarget): void;
  close(): void;
}>((set) => ({
  at: null,
  open: (target) => set({ at: target }),
  close: () => set({ at: null }),
}));

/** Opens Settings at a page, from anywhere. */
export const openSettings = (target: SettingsTarget) => useSettingsDialog.getState().open(target);

/**
 * The window an old Settings address stood for (`/settings/accounts/<id>` and the like), so a
 * bookmark or a link from before decision 324 still lands there; null for anything else.
 */
export function settingsTargetOf(pathname: string, hash = ""): SettingsTarget | null {
  const match = /^\/settings\/([a-z]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return null;
  const page = `/settings/${match[1]}` as SettingsPath;
  // Only Accounts had pages under it: one for each account.
  if (!SETTINGS_PATHS.has(page) || (match[2] && page !== "/settings/accounts")) return null;
  return {
    page,
    ...(match[2] ? { account: decodeURIComponent(match[2]) } : {}),
    ...(hash ? { anchor: hash.replace(/^#/, "") } : {}),
  };
}

const SETTINGS_PATHS: ReadonlySet<string> = new Set<SettingsPath>([
  "/settings/general",
  "/settings/threads",
  "/settings/accounts",
  "/settings/devices",
  "/settings/appearance",
  "/settings/keybindings",
]);
