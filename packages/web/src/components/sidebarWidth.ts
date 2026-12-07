/** The fixed sidebar's width in pixels: where it starts, and how far a drag can take it. */
export const SIDEBAR_DEFAULT = 280;
export const SIDEBAR_MIN = 200;
export const SIDEBAR_MAX = 520;
/** How far one arrow key moves the sidebar's edge. */
export const SIDEBAR_STEP = 16;
/** The sidebar's width folded to a rail: one icon and its margins (decision 220). */
export const SIDEBAR_RAIL = 48;

/**
 * A width the sidebar can take (decision 219): whole pixels between the limits. What is not a
 * width at all (nothing kept yet, or text that is no number) gives the default.
 */
export function sidebarWidth(value: unknown): number {
  const px = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof px !== "number" || !Number.isFinite(px)) return SIDEBAR_DEFAULT;
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, Math.round(px)));
}
