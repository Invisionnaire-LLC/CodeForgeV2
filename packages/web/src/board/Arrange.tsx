import type { Board } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";
import { DEFAULT_BOARD, PRESETS } from "./layouts.ts";

export type Layout = keyof typeof PRESETS | "reset";

/** Replaces the board with a starting layout, after asking: it throws away the current one. */
export function applyLayout(layout: Layout, change: (next: Board) => void) {
  if (!window.confirm(t("board.replaceConfirm"))) return;
  change(layout === "reset" ? DEFAULT_BOARD : PRESETS[layout]);
}
