import { Check, ChevronDown } from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

export interface PickerOption {
  value: string;
  label: string;
  icon: ReactNode;
  /** A few words after the label: what the option is or does. */
  hint?: string | undefined;
}

/**
 * One choice among a few, as a compact button with an icon that opens a menu of the options, each
 * with its own icon (decision 206). It stands where a `<select>` would: the name is the button's
 * tooltip and the menu's heading, the arrow keys move through the options, and Escape, a press
 * outside or a pick closes it.
 */
export function Picker(props: {
  label: string;
  value: string;
  options: readonly PickerOption[];
  onChange(value: string): void;
  disabled?: boolean | undefined;
  /** Said in the tooltip and under the menu's heading. */
  hint?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const current = props.options.find((o) => o.value === props.value);

  // The menu is drawn over the page, so no tile clips it: beside the button, above it when there
  // is more room there, and always inside the window.
  useLayoutEffect(() => {
    const from = button.current;
    const list = menu.current;
    if (!open || !from || !list) return;
    const rect = from.getBoundingClientRect();
    list.style.minWidth = `${rect.width}px`;
    const below = window.innerHeight - rect.bottom - 8;
    const up = below < list.offsetHeight && rect.top > below;
    const top = up ? rect.top - list.offsetHeight - 4 : rect.bottom + 4;
    const left = Math.min(rect.left, window.innerWidth - list.offsetWidth - 8);
    list.style.top = `${Math.max(8, top)}px`;
    list.style.left = `${Math.max(8, left)}px`;
    const chosen = list.querySelector<HTMLElement>('[aria-checked="true"]');
    (chosen ?? list.querySelector<HTMLElement>("button"))?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onDown = (e: PointerEvent) => {
      const inside = (el: HTMLElement | null) => e.target instanceof Node && el?.contains(e.target);
      if (!inside(menu.current) && !inside(button.current)) close();
    };
    // The page moving under the menu would leave it pointing at nothing.
    const onScroll = (e: Event) => {
      if (!(e.target instanceof Node) || !menu.current?.contains(e.target)) close();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const shut = () => {
    setOpen(false);
    button.current?.focus();
  };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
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
  };

  const shown = current?.label ?? props.value;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="picker"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${props.label}: ${shown}`}
        title={props.hint ?? props.label}
        disabled={props.disabled}
        onClick={() => setOpen(!open)}
      >
        {current?.icon}
        <span className="picker-value">{shown}</span>
        <ChevronDown size={13} className="picker-caret" aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className="menu picker-menu"
            role="menu"
            aria-label={props.label}
            onKeyDown={onKey}
          >
            <div className="picker-heading small muted">{props.label}</div>
            {props.options.map((option) => (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={option.value === props.value}
                className="menu-item picker-option"
                onClick={() => {
                  shut();
                  if (option.value !== props.value) props.onChange(option.value);
                }}
              >
                {option.icon}
                <span className="picker-option-label">{option.label}</span>
                {option.hint && (
                  <span className="picker-option-hint small muted">{option.hint}</span>
                )}
                <Check size={14} className="picker-check" aria-hidden="true" />
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
