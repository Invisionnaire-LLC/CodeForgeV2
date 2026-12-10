import { X } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef } from "react";
import { Button } from "~/components/ui/button.tsx";
import { t } from "../i18n/t.ts";

/** How much of a dragged window stays on the screen, so it can always be reached again. */
const KEEP = 120;

/**
 * A large window over the app (decision 232), on the native <dialog> element so focus stays in
 * it. Nothing dims the app behind it. Esc, its close button or a press outside closes it, and
 * dragging its header moves it.
 */
export function Window(props: {
  title: string;
  /** A quiet line after the title, the first thing to give way when the header runs short. */
  note?: string | undefined;
  /** The header's controls, before the close button. */
  tools?: ReactNode;
  onClose(): void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  /** Where the window has been dragged to, and the drag in progress. */
  const moved = useRef({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; left: number; top: number; width: number } | null>(
    null,
  );
  const { onClose } = props;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const cancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    // A press on the page behind lands on the dialog itself: its backdrop covers the page.
    let outside = false;
    const press = (event: Event) => {
      outside = event.target === dialog;
    };
    const click = (event: Event) => {
      if (outside && event.target === dialog) onClose();
    };
    dialog.addEventListener("cancel", cancel);
    dialog.addEventListener("pointerdown", press);
    dialog.addEventListener("click", click);
    return () => {
      dialog.removeEventListener("cancel", cancel);
      dialog.removeEventListener("pointerdown", press);
      dialog.removeEventListener("click", click);
    };
  }, [onClose]);
  const grab = (event: PointerEvent<HTMLElement>) => {
    const dialog = ref.current;
    if (!dialog || event.button !== 0 || (event.target as Element).closest("button")) return;
    const box = dialog.getBoundingClientRect();
    drag.current = {
      x: event.clientX - moved.current.x,
      y: event.clientY - moved.current.y,
      left: box.left - moved.current.x,
      top: box.top - moved.current.y,
      width: box.width,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const from = drag.current;
    const dialog = ref.current;
    if (!from || !dialog) return;
    const within = (value: number, low: number, high: number) =>
      Math.max(low, Math.min(high, value));
    const x = within(
      event.clientX - from.x,
      KEEP - from.width - from.left,
      window.innerWidth - KEEP - from.left,
    );
    // The header never leaves the top of the screen, or the window could not be dragged back.
    const y = within(event.clientY - from.y, -from.top, window.innerHeight - 48 - from.top);
    moved.current = { x, y };
    dialog.style.translate = `${x}px ${y}px`;
  };
  const drop = () => {
    drag.current = null;
  };
  return (
    <dialog ref={ref} className="window" aria-label={props.title}>
      <header
        className="window-head"
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        <h2 className="window-title">{props.title}</h2>
        <span className="window-note small muted">{props.note}</span>
        {props.tools}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          title={t("window.close")}
          aria-label={t("window.close")}
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </Button>
      </header>
      <div className="window-body">
        <div className="window-page">{props.children}</div>
      </div>
    </dialog>
  );
}
