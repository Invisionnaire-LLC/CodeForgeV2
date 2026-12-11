import { lazy, Suspense, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { ItemTitle } from "~/components/ui/item.tsx";
import { tabTriggerVariants } from "~/components/ui/tabs.tsx";
import { cn } from "~/lib/utils.ts";
import { t } from "../../i18n/t.ts";
import {
  DEFAULT_ROW_ICONS,
  ROW_ICON_NAMES,
  ROW_ICON_SLOTS,
  type RowIconSlot,
  rowIcon,
} from "../rowIcons.ts";
import { useDisplayPrefs } from "../useDisplayPrefs.ts";

const RowGlyph = lazy(() => import("../iconSets.tsx").then((m) => ({ default: m.RowGlyph })));

// Inline styles, as the stylesheet is at its budget (decision 252).
const SLOTS = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))",
  gap: 4,
} as const;
const SLOT = { display: "flex", alignItems: "center", gap: 8, minWidth: 0 } as const;
const PICKER = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 4 } as const;

/**
 * The icon each kind of timeline row wears on this device (decision 257): every kind with its
 * icon; clicking one opens the icons to pick from, with None and Default.
 */
export function RowIconsField() {
  const choices = useDisplayPrefs((s) => s.rowIcons);
  const setRowIcon = useDisplayPrefs((s) => s.setRowIcon);
  const [open, setOpen] = useState<RowIconSlot | null>(null);
  const current = open ? (choices[open] ?? DEFAULT_ROW_ICONS[open]) : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, width: "100%" }}>
      <span>
        <ItemTitle as="span">{t("display.rowIcons")}</ItemTitle>
        <span className="text-[12px] text-muted-foreground block mt-0.5">
          {t("display.rowIconsHint")}
        </span>
      </span>
      <div style={SLOTS}>
        {ROW_ICON_SLOTS.map((slot) => {
          const name = rowIcon(slot, choices);
          return (
            <span key={slot} style={SLOT}>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={cn(open === slot && "bg-secondary text-foreground")}
                aria-expanded={open === slot}
                aria-label={t("display.rowIconChange", { kind: t(`rowSlot.${slot}`) })}
                title={t("display.rowIconChange", { kind: t(`rowSlot.${slot}`) })}
                onClick={() => setOpen(open === slot ? null : slot)}
              >
                {name ? (
                  <Suspense fallback={null}>
                    <RowGlyph name={name} size={16} />
                  </Suspense>
                ) : (
                  <span className="text-[12px]">–</span>
                )}
              </Button>
              <span className="text-[12px]">{t(`rowSlot.${slot}`)}</span>
            </span>
          );
        })}
      </div>
      {open && (
        // biome-ignore lint/a11y/useSemanticElements: a grid of toggle buttons, not a form's fieldset
        <div role="group" aria-label={t(`rowSlot.${open}`)} style={PICKER}>
          {ROW_ICON_NAMES.map((name) => {
            return (
              <Button
                key={name}
                type="button"
                variant="ghost"
                size="icon"
                className={cn(current === name && "bg-secondary text-foreground")}
                aria-pressed={current === name}
                aria-label={t(`rowIconName.${name}`)}
                title={t(`rowIconName.${name}`)}
                onClick={() => setRowIcon(open, name)}
              >
                <Suspense fallback={null}>
                  <RowGlyph name={name} size={16} />
                </Suspense>
              </Button>
            );
          })}
          <button
            type="button"
            className={tabTriggerVariants({ active: current === "none" })}
            aria-pressed={current === "none"}
            onClick={() => setRowIcon(open, "none")}
          >
            {t("rowIcon.none")}
          </button>
          <Button type="button" variant="link" size="sm" onClick={() => setRowIcon(open, null)}>
            {t("rowIcon.default")}
          </Button>
        </div>
      )}
    </div>
  );
}
