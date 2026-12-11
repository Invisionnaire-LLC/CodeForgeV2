import { Fragment, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "~/components/ui/dropdown-menu.tsx";
import { cn } from "~/lib/utils.ts";
import { layerFor, raise } from "./topLayer.ts";

/** The items the keys move through: a disabled one is passed over. */
const ITEMS = '[role="menuitem"]:not(:disabled)';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  danger?: boolean;
  /** Shown but not run, and skipped by the arrow keys. */
  disabled?: boolean;
  /** A quieter second line under the label, such as why the item is disabled. */
  detail?: string;
  /** Starts a new group: a line is drawn above this item. */
  separated?: boolean;
  /** A quiet title above this item, naming the group it starts. */
  heading?: string;
  /** What assistive technology reads when the label alone does not say what the item does. */
  ariaLabel?: string;
  run(): void;
}

/**
 * A menu at the pointer, for a right-click (or the keyboard's menu key). Arrow keys move, Enter
 * runs, and Escape, a press elsewhere, a scroll or a resize closes it; focus then goes back to
 * where it was (decision 215).
 */
export function ContextMenu(props: {
  at: { x: number; y: number };
  /** `end`: `at` is the menu's top-right corner, for a menu opened from a button at a right edge. */
  align?: "start" | "end";
  label: string;
  items: readonly ContextMenuItem[];
  onClose(): void;
}) {
  const { onClose } = props;
  const menu = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);
  const [place, setPlace] = useState(props.at);
  // Over the window it opens in, if any (decision 304): focus is still where the menu came from.
  const [host] = useState(() => layerFor(document.activeElement));

  // Keep the whole menu on screen: flip it to the other side of the pointer near an edge.
  useLayoutEffect(() => {
    if (menu.current) raise(menu.current);
    const box = menu.current?.getBoundingClientRect();
    if (!box) return;
    const left = props.align === "end" ? props.at.x - box.width : props.at.x;
    const x = left + box.width > window.innerWidth - 8 ? props.at.x - box.width : left;
    const y =
      props.at.y + box.height > window.innerHeight - 8 ? props.at.y - box.height : props.at.y;
    setPlace({ x: Math.max(8, x), y: Math.max(8, y) });
  }, [props.at, props.align]);

  useEffect(() => {
    opener.current = document.activeElement;
    menu.current?.querySelector<HTMLElement>(ITEMS)?.focus();
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("resize", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("resize", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("scroll", onClose, true);
      if (opener.current instanceof HTMLElement && opener.current.isConnected) {
        opener.current.focus();
      }
    };
  }, [onClose]);

  const move = (step: number | "first" | "last") => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      step === "first"
        ? 0
        : step === "last"
          ? items.length - 1
          : (at + step + items.length) % items.length;
    items[next]?.focus();
  };

  return createPortal(
    <DropdownMenuContent
      ref={menu}
      className="fixed z-40 min-w-52.5 max-w-75 m-0"
      aria-label={props.label}
      style={{ left: place.x, top: place.y }}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        } else if (e.key === "Home") {
          e.preventDefault();
          move("first");
        } else if (e.key === "End") {
          e.preventDefault();
          move("last");
        }
      }}
    >
      {props.items.map((item) => (
        <Fragment key={item.id}>
          {item.separated && <DropdownMenuSeparator />}
          {item.heading && (
            <DropdownMenuLabel className="pt-1.5 pb-1 text-[11px] font-medium" aria-hidden="true">
              {item.heading}
            </DropdownMenuLabel>
          )}
          <DropdownMenuItem
            variant={item.danger ? "destructive" : "default"}
            className="flex items-center gap-[9px] focus-visible:bg-[color-mix(in_srgb,var(--text)_11%,transparent)] focus-visible:outline-none"
            disabled={item.disabled}
            aria-label={item.ariaLabel}
            title={item.detail}
            onClick={() => {
              onClose();
              item.run();
            }}
          >
            <span
              className={cn(
                "inline-flex w-4 flex-none justify-center",
                !item.danger && "text-muted-foreground",
                item.disabled && "opacity-50",
              )}
              aria-hidden="true"
            >
              {item.icon}
            </span>
            {item.detail ? (
              <span className="flex min-w-0 flex-col">
                <span>{item.label}</span>
                <span className="text-[11.5px] leading-snug text-muted-foreground">
                  {item.detail}
                </span>
              </span>
            ) : (
              item.label
            )}
          </DropdownMenuItem>
        </Fragment>
      ))}
    </DropdownMenuContent>,
    host,
  );
}
