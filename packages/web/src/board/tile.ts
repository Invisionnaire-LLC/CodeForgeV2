/**
 * A tile's title bar and its name, shared with the fixed sidebar and the side panel, which name
 * themselves the same way. `board-tile-title` stays as a hook: while arranging, a press on the
 * name lands on the tile (the stylesheet's board rules).
 */
export const TILE_HEAD =
  "relative z-2 flex min-h-[34px] items-center gap-0.5 border-b border-border px-1.5";

export const TILE_TITLE =
  "board-tile-title inline-flex items-center gap-1.5 px-1.5 text-[12.5px] font-medium text-muted-foreground select-none";
