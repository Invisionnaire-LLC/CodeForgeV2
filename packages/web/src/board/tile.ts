/**
 * A tile's title bar and its name, shared with the fixed sidebar and the side panel, which name
 * themselves the same way. `board-tile-title` stays as a hook: while arranging, a press on the
 * name lands on the tile (the stylesheet's board rules).
 */
export const TILE_HEAD =
  "relative z-2 flex min-h-[34px] items-center gap-0.5 border-b border-border px-1.5";

export const TILE_TITLE =
  "board-tile-title inline-flex items-center gap-1.5 px-1.5 text-[12.5px] font-medium text-muted-foreground select-none";

/**
 * The row of controls at the top of a module: it stays while the module scrolls. Its inset, 12px,
 * is the title bar's, and what a module shows under it keeps to it too (decision 339).
 */
export const TILE_BAR =
  "sticky top-0 z-1 flex items-center gap-2 border-b border-border bg-card px-3 py-2";
