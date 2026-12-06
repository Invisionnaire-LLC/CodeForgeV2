import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { Swatch, themeLabel, themeTokens } from "../components/settings/AppearancePage.tsx";
import { t } from "../i18n/t.ts";
import { BUILTIN_THEMES, useThemeState } from "./apply.ts";

/**
 * "Change theme" from the palette (10, themes): each theme applies live as the selection moves;
 * Enter keeps it, Esc goes back to the one before.
 */
export function ThemePicker() {
  const [open, setOpen] = useState(false);
  useAction("theme.pick", () => setOpen(true));
  if (!open) return null;
  return <PickerDialog onClose={() => setOpen(false)} />;
}

function PickerDialog(props: { onClose(): void }) {
  const themes = useShell((s) => s.themes);
  const { selected, select, setPreview } = useThemeState();
  const ids = [...BUILTIN_THEMES, ...themes.map((th) => th.id)];
  const [index, setIndex] = useState(Math.max(0, ids.indexOf(selected)));
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const { onClose } = props;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    list.current?.focus();
    const cancel = (event: Event) => {
      event.preventDefault();
      setPreview(null);
      onClose();
    };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, [onClose, setPreview]);

  const move = (to: number) => {
    const next = (to + ids.length) % ids.length;
    setIndex(next);
    setPreview(ids[next] ?? null);
  };
  const keep = (n = index) => {
    const id = ids[n];
    if (id) select(id);
    onClose();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      move(index + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      move(index - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      keep();
    }
  };
  return (
    <dialog ref={ref} className="palette card" aria-label={t("action.theme")}>
      <p className="small muted palette-hint">{t("theme.pickerHint")}</p>
      <ul
        ref={list}
        className="palette-list"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the list takes the arrow keys
        tabIndex={0}
        aria-label={t("action.theme")}
        onKeyDown={onKeyDown}
      >
        {ids.map((id, n) => (
          <li key={id}>
            <button
              type="button"
              tabIndex={-1}
              aria-current={n === index ? "true" : undefined}
              className={`palette-item${n === index ? " palette-item-active" : ""}`}
              onMouseEnter={() => move(n)}
              onClick={() => keep(n)}
            >
              <span className="theme-row">
                <Swatch tokens={themeTokens(id, themes)} />
                {themeLabel(id, themes)}
              </span>
              {id === selected && <span className="small muted">{t("theme.current")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
