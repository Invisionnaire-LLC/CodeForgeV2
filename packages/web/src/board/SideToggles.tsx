import { PanelBottom, PanelLeft, PanelRight } from "lucide-react";
import { useAction } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { SIDES, type Side } from "./sides.ts";
import { useSides } from "./useSides.ts";

const ICONS = { left: PanelLeft, bottom: PanelBottom, right: PanelRight };
const LABELS = {
  left: "action.toggleSidebar",
  bottom: "action.toggleBottom",
  right: "action.togglePanel",
} as const;

/**
 * Three buttons in the thread header that show or hide what is left of the chat, below it and
 * right of it (decision 194). A side with nothing on it has nothing to hide, and arrange mode
 * shows the whole board, so its button is off then. The same actions are in the palette (S71).
 */
export function SideToggles(props: { present: Record<Side, boolean>; arranging: boolean }) {
  const hidden = useSides((s) => s.hidden);
  const toggle = useSides((s) => s.toggle);
  const usable = (side: Side) => props.present[side] && !props.arranging;
  useAction("panel.left", () => toggle("left"), { enabled: usable("left") });
  useAction("panel.bottom", () => toggle("bottom"), { enabled: usable("bottom") });
  useAction("panel.right", () => toggle("right"), { enabled: usable("right") });
  return (
    <span className="side-toggles">
      {SIDES.map((side) => {
        const Icon = ICONS[side];
        const label = t(LABELS[side]);
        return (
          <button
            key={side}
            type="button"
            className="icon-button side-toggle"
            aria-label={label}
            title={label}
            aria-pressed={props.present[side] && !hidden[side]}
            disabled={!usable(side)}
            onClick={() => toggle(side)}
          >
            <Icon size={15} aria-hidden="true" />
          </button>
        );
      })}
    </span>
  );
}
