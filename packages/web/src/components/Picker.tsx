import { Check, ChevronDown } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Button, buttonVariants } from "~/components/ui/button.tsx";
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "~/components/ui/dropdown-menu.tsx";
import { cn } from "~/lib/utils.ts";
import { layerFor, raise } from "./topLayer.ts";

export interface PickerOption {
  value: string;
  label: string;
  icon: ReactNode;
  /** A few words after the label: what the option is or does. */
  hint?: string | undefined;
  /** A small button at the row's end for something about the option itself, like viewing it. */
  action?: { label: string; icon: ReactNode; run(): void } | undefined;
}

/**
 * Places a floating panel by its button and closes it when the page moves on. The panel is drawn
 * over the page, so no tile clips it, and over the window it opens in (decision 304): beside the button, above it when there is more room there,
 * and always inside the window. A press outside, a scroll of the page or a resize closes it.
 * `contents` stands for what the panel shows: a change places it again, for a list that loads.
 */
export function useFloating(
  open: boolean,
  setOpen: (open: boolean) => void,
  button: RefObject<HTMLButtonElement | null>,
  panel: RefObject<HTMLDivElement | null>,
  onPlaced?: (panel: HTMLDivElement) => void,
  contents?: unknown,
) {
  const placed = useRef(onPlaced);
  placed.current = onPlaced;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `contents` changes the panel's size.
  useLayoutEffect(() => {
    const from = button.current;
    const list = panel.current;
    if (!open || !from || !list) return;
    raise(list);
    const rect = from.getBoundingClientRect();
    list.style.minWidth = `${rect.width}px`;
    const below = window.innerHeight - rect.bottom - 8;
    const up = below < list.offsetHeight && rect.top > below;
    const top = up ? rect.top - list.offsetHeight - 4 : rect.bottom + 4;
    const left = Math.min(rect.left, window.innerWidth - list.offsetWidth - 8);
    list.style.top = `${Math.max(8, top)}px`;
    list.style.left = `${Math.max(8, left)}px`;
    placed.current?.(list);
  }, [open, button, panel, contents]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: PointerEvent) => {
      const inside = (el: HTMLElement | null) => e.target instanceof Node && el?.contains(e.target);
      if (!inside(panel.current) && !inside(button.current)) close();
    };
    // The page moving under the panel would leave it pointing at nothing.
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !panel.current?.contains(e.target)) close();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open, setOpen, button, panel]);
}

/**
 * One choice among a few, as a compact button with an icon that opens a menu of the options, each
 * with its own icon (decision 206). It stands where a `<select>` would: the name is the button's
 * tooltip and the menu's heading, the arrow keys move through the options, and Escape, a press
 * outside or a pick closes it. An option's own action sits at its row's end: Right reaches it
 * from the option, Left goes back.
 */
export function Picker(props: {
  label: string;
  value: string;
  options: readonly PickerOption[];
  onChange(value: string): void;
  disabled?: boolean | undefined;
  /** Said in the tooltip and under the menu's heading. */
  hint?: string | undefined;
  /** Only the icon shows on the button; the name and the choice are its tooltip. */
  iconOnly?: boolean | undefined;
  /** Compact triggers can omit the arrow or shorten the displayed default. */
  hideChevron?: boolean;
  className?: string;
  buttonLabel?: string | undefined;
  /** The button's icon, where it is not the chosen option's own. */
  buttonIcon?: ReactNode;
  /** Something to do rather than choose, under a line after the options. */
  extra?: { label: string; icon: ReactNode; run(): void } | undefined;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = props.options.find((o) => o.value === props.value);

  useFloating(open, setOpen, button, menu, (list) => {
    const chosen = list.querySelector<HTMLElement>('[aria-checked="true"]');
    (chosen ?? list.querySelector<HTMLElement>("button"))?.focus();
  });

  const shut = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [
      ...(menu.current?.querySelectorAll<HTMLElement>(
        '[role="menuitemradio"], [role="menuitem"]',
      ) ?? []),
    ];
    const row = document.activeElement?.closest(".picker-row");
    const at = items.findIndex((item) => item === document.activeElement || row?.contains(item));
    const go = (index: number) => {
      e.preventDefault();
      items[(index + items.length) % items.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      shut();
    } else if (e.key === "Tab") setOpen(false);
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") go(at - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(items.length - 1);
    else if (e.key === "ArrowRight") row?.querySelector<HTMLElement>(".picker-action")?.focus();
    else if (e.key === "ArrowLeft") items[at]?.focus();
  };
  const actions = props.options.some((o) => o.action);

  const shown = current?.label ?? props.value;
  const name = `${props.label}: ${shown}`;
  return (
    <>
      <button
        ref={button}
        type="button"
        className={
          props.iconOnly
            ? cn(buttonVariants({ variant: "ghost", size: "icon" }), "picker-icon")
            : cn(
                "inline-flex h-7 min-w-0 max-w-60 cursor-pointer items-center gap-1.5 rounded-sm border border-border bg-transparent px-2 text-[12.5px] disabled:cursor-default disabled:opacity-55 hover:not-disabled:bg-accent aria-expanded:bg-accent [&>svg]:flex-none",
                props.className,
              )
        }
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={name}
        title={
          props.iconOnly || props.hideChevron
            ? [name, props.hint].filter(Boolean).join("\n")
            : (props.hint ?? name)
        }
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        {props.buttonIcon ?? current?.icon}
        {!props.iconOnly && (
          <>
            <span className="overflow-hidden text-ellipsis whitespace-nowrap">
              {props.buttonLabel ?? shown}
            </span>
            {!props.hideChevron && (
              <ChevronDown size={13} className="text-muted-foreground" aria-hidden="true" />
            )}
          </>
        )}
      </button>
      {open &&
        createPortal(
          <DropdownMenuContent
            ref={menu}
            className="fixed z-30 m-0 max-w-90 max-h-[min(340px,calc(100vh_-_16px))] overflow-y-auto"
            aria-label={props.label}
            onKeyDown={onKey}
          >
            <DropdownMenuLabel>{props.label}</DropdownMenuLabel>
            {props.options.map((option) => {
              const item = (
                <DropdownMenuItem
                  key={option.value}
                  role="menuitemradio"
                  aria-checked={option.value === props.value}
                  className={cn(
                    "group/option flex items-center gap-2 [&>svg]:flex-none",
                    actions && "min-w-0 flex-1",
                  )}
                  onClick={() => {
                    shut();
                    if (option.value !== props.value) props.onChange(option.value);
                  }}
                >
                  {option.icon}
                  <span className="whitespace-nowrap">{option.label}</span>
                  {option.hint && (
                    <span className="text-[12px] text-muted-foreground flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                      {option.hint}
                    </span>
                  )}
                  <Check
                    size={14}
                    className="invisible ml-auto group-aria-checked/option:visible"
                    aria-hidden="true"
                  />
                </DropdownMenuItem>
              );
              // Where any option has an action, every row keeps its place for one, so the
              // checkmarks line up.
              if (!actions) return item;
              const { action } = option;
              return (
                <div key={option.value} className="picker-row flex items-center gap-0.5">
                  {item}
                  {action ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="picker-action w-6 flex-none"
                      aria-label={action.label}
                      title={action.label}
                      onClick={() => {
                        setOpen(false);
                        action.run();
                      }}
                    >
                      {action.icon}
                    </Button>
                  ) : (
                    <span className="picker-action w-6 flex-none" aria-hidden="true" />
                  )}
                </div>
              );
            })}
            {props.extra && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="flex items-center gap-2 [&>svg]:flex-none"
                  onClick={() => {
                    setOpen(false);
                    props.extra?.run();
                  }}
                >
                  {props.extra.icon}
                  <span className="whitespace-nowrap">{props.extra.label}</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>,
          layerFor(button.current),
        )}
    </>
  );
}
