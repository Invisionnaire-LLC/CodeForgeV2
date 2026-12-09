import { lazy, Suspense, useState } from "react";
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
        <span className="account-title">{t("display.rowIcons")}</span>
        <span className="small muted setting-hint">{t("display.rowIconsHint")}</span>
      </span>
      <div style={SLOTS}>
        {ROW_ICON_SLOTS.map((slot) => {
          const name = rowIcon(slot, choices);
          return (
            <span key={slot} style={SLOT}>
              <button
                type="button"
                className={`icon-button${open === slot ? " board-tab-active" : ""}`}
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
                  <span className="small">–</span>
                )}
              </button>
              <span className="small">{t(`rowSlot.${slot}`)}</span>
            </span>
          );
        })}
      </div>
      {open && (
        // biome-ignore lint/a11y/useSemanticElements: a grid of toggle buttons, not a form's fieldset
        <div role="group" aria-label={t(`rowSlot.${open}`)} style={PICKER}>
          {ROW_ICON_NAMES.map((name) => {
            return (
              <button
                key={name}
                type="button"
                className={`icon-button${current === name ? " board-tab-active" : ""}`}
                aria-pressed={current === name}
                aria-label={t(`rowIconName.${name}`)}
                title={t(`rowIconName.${name}`)}
                onClick={() => setRowIcon(open, name)}
              >
                <Suspense fallback={null}>
                  <RowGlyph name={name} size={16} />
                </Suspense>
              </button>
            );
          })}
          <button
            type="button"
            className={`board-tab${current === "none" ? " board-tab-active" : ""}`}
            aria-pressed={current === "none"}
            onClick={() => setRowIcon(open, "none")}
          >
            {t("rowIcon.none")}
          </button>
          <button
            type="button"
            className="link-button small"
            onClick={() => setRowIcon(open, null)}
          >
            {t("rowIcon.default")}
          </button>
        </div>
      )}
    </div>
  );
}
