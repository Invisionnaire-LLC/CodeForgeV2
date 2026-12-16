import { type RefObject, useLayoutEffect, useRef } from "react";

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GLIDE_MS = 220;
const APPEAR_MS = 160;
/** Quick to start, gentle to stop. */
const EASING = "cubic-bezier(0.2, 0, 0, 1)";

export const reducedMotion = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The tile's element on the board: a direct child marked with its id. */
export function tileNode(board: HTMLElement | null, tileId: string): HTMLElement | null {
  return board?.querySelector<HTMLElement>(`:scope > [data-tile="${CSS.escape(tileId)}"]`) ?? null;
}

/**
 * Tiles glide to their new place and size when the layout changes, and a new tile fades in
 * (decision 196). `layout` names what is drawn: the effect runs when it changes. A tile let go
 * mid-drag is put in `dropped` with its distance from its place, and glides from there.
 *
 * The grid places tiles, which cannot be transitioned, so each tile is drawn at its old box with
 * a transform that then runs out. A resized board moves every tile at once and is not animated,
 * and nothing is when the system asks for reduced motion.
 */
export function useGlide(board: RefObject<HTMLElement | null>, layout: string, enabled: boolean) {
  const last = useRef<{ width: number; height: number; boxes: Map<string, Box> } | null>(null);
  const dropped = useRef<{ id: string; dx: number; dy: number } | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `layout` is the signal that the tiles' boxes changed
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const before = last.current;
    const boxes = new Map<string, Box>();
    const steady =
      enabled &&
      before !== null &&
      before.width === root.clientWidth &&
      before.height === root.clientHeight &&
      !reducedMotion();
    for (const node of root.querySelectorAll<HTMLElement>(":scope > [data-tile]")) {
      const id = node.dataset.tile ?? "";
      const box = {
        x: node.offsetLeft,
        y: node.offsetTop,
        w: node.offsetWidth,
        h: node.offsetHeight,
      };
      boxes.set(id, box);
      if (!steady || typeof node.animate !== "function" || box.w === 0 || box.h === 0) continue;
      const was = before.boxes.get(id);
      if (!was) {
        node.animate(
          [
            { opacity: 0, transform: "scale(0.97)" },
            { opacity: 1, transform: "none" },
          ],
          { duration: APPEAR_MS, easing: EASING },
        );
        continue;
      }
      const drop = dropped.current?.id === id ? dropped.current : null;
      const dx = was.x + (drop?.dx ?? 0) - box.x;
      const dy = was.y + (drop?.dy ?? 0) - box.y;
      if (dx === 0 && dy === 0 && was.w === box.w && was.h === box.h) continue;
      const from = `translate(${dx}px, ${dy}px) scale(${was.w / box.w}, ${was.h / box.h})`;
      node.animate([{ transform: from }, { transform: "none" }], {
        duration: GLIDE_MS,
        easing: EASING,
      });
    }
    last.current = { width: root.clientWidth, height: root.clientHeight, boxes };
    dropped.current = null;
  }, [board, layout, enabled]);
  return dropped;
}
