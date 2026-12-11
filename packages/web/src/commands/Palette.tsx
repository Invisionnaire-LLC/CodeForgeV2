import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { COMMAND_DIALOG, COMMAND_LIST, commandItemClass } from "~/components/ui/command.tsx";
import { useModalDialog } from "~/components/ui/dialog.tsx";
import { Input } from "~/components/ui/input.tsx";
import { t } from "../i18n/t.ts";
import { formatShortcut, matches, parseShortcut } from "./keys.ts";
import { ACTIONS, bindingOf, type RegisteredAction, useRegistry } from "./registry.ts";

const labelOf = (action: RegisteredAction) => {
  if (action.label) return action.label;
  const entry = ACTIONS[action.id];
  return entry ? t(entry.label, entry.params) : action.id;
};

const typing = (target: EventTarget | null) => {
  const el = target as HTMLElement | null;
  return (
    !!el &&
    (el.tagName === "INPUT" ||
      el.tagName === "TEXTAREA" ||
      el.tagName === "SELECT" ||
      el.isContentEditable ||
      !!el.closest(".xterm"))
  );
};

/** Runs whatever action a keypress is bound to (14). Plain keys never fire while typing. */
export function useShortcuts() {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const { handlers, overrides } = useRegistry.getState();
      for (const [id, list] of Object.entries(handlers)) {
        const binding = bindingOf(id, overrides);
        const shortcut = binding ? parseShortcut(binding) : null;
        if (!shortcut || !matches(event, shortcut)) continue;
        if (!shortcut.mod && !shortcut.alt && typing(event.target)) continue;
        event.preventDefault();
        event.stopPropagation();
        list.at(-1)?.run();
        return;
      }
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () => window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}

/** Every available action, searchable, with its shortcut (10, command palette; S71). */
export function Palette() {
  const open = useRegistry((s) => s.paletteOpen);
  const setOpen = useRegistry((s) => s.setPaletteOpen);
  const handlers = useRegistry((s) => s.handlers);
  const overrides = useRegistry((s) => s.overrides);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open) {
      returnFocus.current = document.activeElement as HTMLElement | null;
      setQuery("");
      setIndex(0);
      input.current?.focus();
    } else {
      returnFocus.current?.focus?.();
    }
  }, [open]);

  const items = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return Object.entries(handlers)
      .filter(([id]) => id !== "palette.open")
      .map(([id, list]) => {
        const action = list.at(-1) as RegisteredAction;
        return { id, action, label: labelOf(action), binding: bindingOf(id, overrides) };
      })
      .filter(({ label, action }) => {
        const text = `${label} ${action.keywords ?? ""}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [handlers, overrides, query]);

  if (!open) return null;
  const run = (n: number) => {
    const item = items[n];
    if (!item) return;
    setOpen(false);
    // After the palette closes, so focus moves where the action wants it.
    setTimeout(() => item.action.run(), 0);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      run(index);
    }
  };
  return (
    <PaletteDialog onClose={() => setOpen(false)}>
      <Input
        ref={input}
        aria-label={t("action.palette")}
        aria-controls="palette-list"
        value={query}
        placeholder={t("palette.placeholder")}
        onChange={(e) => {
          setQuery(e.target.value);
          setIndex(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id="palette-list" className={COMMAND_LIST}>
        {items.length === 0 && (
          <li className="text-muted-foreground text-[12px] py-1.5 px-2">{t("palette.none")}</li>
        )}
        {items.map((item, n) => (
          <li key={item.id}>
            <button
              type="button"
              tabIndex={-1}
              aria-current={n === index ? "true" : undefined}
              className={commandItemClass(n === index)}
              onMouseEnter={() => setIndex(n)}
              onClick={() => run(n)}
            >
              <span>{item.label}</span>
              {item.binding && (
                <kbd className="[font:11px_var(--font-code)] py-[1px] px-1.5 border border-border rounded-[4px] text-muted-foreground">
                  {formatShortcut(item.binding)}
                </kbd>
              )}
            </button>
          </li>
        ))}
      </ul>
    </PaletteDialog>
  );
}

/** The palette's modal: Esc and a click outside close it; focus stays inside (10, a11y). */
function PaletteDialog(props: { onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { onClose } = props;
  useModalDialog(ref, onClose);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const outside = (event: MouseEvent) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener("mousedown", outside);
    return () => dialog.removeEventListener("mousedown", outside);
  }, [onClose]);
  return (
    <dialog ref={ref} className={COMMAND_DIALOG} aria-label={t("action.palette")}>
      {props.children}
    </dialog>
  );
}
