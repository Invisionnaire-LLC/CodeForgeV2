import { type KeyboardEvent, type PointerEvent, useRef } from "react";
import { t } from "../i18n/t.ts";
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, SIDEBAR_STEP } from "./sidebarWidth.ts";
import { useDisplayPrefs } from "./useDisplayPrefs.ts";

/**
 * The gap right of the fixed sidebar, which resizes it (decision 219): a drag moves the edge, a
 * double-click puts it back, and the arrow keys move it in steps. The width is this device's.
 */
export function SidebarEdge() {
  const width = useDisplayPrefs((s) => s.sidebarWidth);
  const setWidth = useDisplayPrefs((s) => s.setSidebarWidth);
  const drag = useRef<{ from: number; width: number } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // No text is selected by a drag that starts here.
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { from: e.clientX, width };
  };
  const onMove = (e: PointerEvent) => {
    if (drag.current) setWidth(drag.current.width + e.clientX - drag.current.from);
  };
  const onUp = () => {
    drag.current = null;
  };
  const onKey = (e: KeyboardEvent) => {
    const to: Record<string, number> = {
      ArrowLeft: width - SIDEBAR_STEP,
      ArrowRight: width + SIDEBAR_STEP,
      Home: SIDEBAR_MIN,
      End: SIDEBAR_MAX,
    };
    const next = to[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setWidth(next);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a window splitter that takes focus, which <hr> cannot be
    <div
      className="relative z-4 my-1.5 -mr-1.5 w-1.5 flex-none cursor-ew-resize touch-none rounded-[3px] [transition:background-color_0.12s_0.08s] hover:bg-[color-mix(in_srgb,var(--accent)_60%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--accent)_60%,transparent)] narrow:hidden [.sidebar-hidden>&]:hidden"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("sidebar.resize")}
      aria-valuenow={width}
      aria-valuemin={SIDEBAR_MIN}
      aria-valuemax={SIDEBAR_MAX}
      title={t("sidebar.resize")}
      tabIndex={0}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={() => setWidth(SIDEBAR_DEFAULT)}
      onKeyDown={onKey}
    />
  );
}
