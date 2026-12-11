/*
 * A floating panel (a picker's menu, a context menu) is drawn on the browser's top layer, as a
 * manual popover, inside the modal window it opens from (decision 304). A modal `<dialog>` sits on
 * the top layer and makes the page under it inert, so a panel drawn on the page's body would show
 * behind the window, whatever its z-index, and could not be clicked. Inside the window it stays
 * live; on the top layer it is drawn over the window, placed against the screen even when the
 * window has been dragged, and not cut off by the window's scrolling.
 */

/**
 * Where a floating panel goes: the open window `from` is in, else the window on top (the only one
 * a press can reach while it is open), else the page.
 */
export function layerFor(from?: Element | null): Element {
  const own = from?.closest("dialog[open]");
  if (own) return own;
  const open = document.querySelectorAll("dialog[open]");
  return open[open.length - 1] ?? document.body;
}

/** Puts a mounted panel on the top layer; call it before measuring the panel. */
export function raise(panel: HTMLElement) {
  if (typeof panel.showPopover !== "function" || !panel.isConnected) return;
  if (!panel.hasAttribute("popover")) panel.setAttribute("popover", "manual");
  if (!panel.matches(":popover-open")) panel.showPopover();
}
