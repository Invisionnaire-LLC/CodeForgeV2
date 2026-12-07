import { useAction } from "../commands/registry.ts";
import type { Side } from "./sides.ts";
import { useSides } from "./useSides.ts";

/**
 * Show or hide what is left of the chat, below it and right of it (decision 194), from the
 * palette and the shortcuts: the thread header has no buttons for it (decision 203). A side with
 * nothing on it has nothing to hide, and arrange mode shows the whole board, so its action is
 * off then.
 */
export function useSideActions(present: Record<Side, boolean>, arranging: boolean) {
  const toggle = useSides((s) => s.toggle);
  const usable = (side: Side) => present[side] && !arranging;
  useAction("panel.left", () => toggle("left"), { enabled: usable("left") });
  useAction("panel.bottom", () => toggle("bottom"), { enabled: usable("bottom") });
  useAction("panel.right", () => toggle("right"), { enabled: usable("right") });
}
