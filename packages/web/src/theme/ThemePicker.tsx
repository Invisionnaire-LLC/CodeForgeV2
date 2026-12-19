import { type KeyboardEvent, useCallback, useEffect, useRef, useState } from "react";
import { COMMAND_DIALOG, COMMAND_LIST, commandItemClass } from "~/components/ui/command.tsx";
import { useModalDialog } from "~/components/ui/dialog.tsx";
import { useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { BUILTIN_THEMES, useThemeState } from "./apply.ts";
import { Swatch, themeLabel, themePreview, themeTokens } from "./swatch.tsx";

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

  // Esc goes back to the theme from before.
  const cancel = useCallback(() => {
    setPreview(null);
    onClose();
  }, [onClose, setPreview]);
  useModalDialog(ref, cancel);
  useEffect(() => list.current?.focus(), []);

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
    <dialog ref={ref} className={COMMAND_DIALOG} aria-label={t("action.theme")}>
      <p className="text-[12px] text-muted-foreground mt-0.5 mr-1 mb-1 ml-1">
        {t("theme.pickerHint")}
      </p>
      <ul
        ref={list}
        className={COMMAND_LIST}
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
              className={commandItemClass(n === index)}
              onMouseEnter={() => move(n)}
              onClick={() => keep(n)}
            >
              <span className="inline-flex items-center gap-2.5">
                <Swatch tokens={themeTokens(id, themes)} preview={themePreview(id, themes)} />
                {themeLabel(id, themes)}
              </span>
              {id === selected && (
                <span className="text-[12px] text-muted-foreground">{t("theme.current")}</span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
