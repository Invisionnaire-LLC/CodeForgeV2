import { X } from "lucide-react";
import { type PointerEvent, type ReactNode, useEffect, useRef } from "react";
import { Button } from "~/components/ui/button.tsx";
import { useModalDialog } from "~/components/ui/dialog.tsx";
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
  useModalDialog(ref, onClose);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    // A press on the page behind lands on the dialog itself: its backdrop covers the page.
    let outside = false;
    const press = (event: Event) => {
      outside = event.target === dialog;
    };
    const click = (event: Event) => {
      if (outside && event.target === dialog) onClose();
    };
    dialog.addEventListener("pointerdown", press);
    dialog.addEventListener("click", click);
    return () => {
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
    <dialog
      ref={ref}
      className="h-[min(960px,100vh_-_48px)] max-h-none w-[min(1280px,100vw_-_48px)] max-w-none overflow-hidden rounded-[16px] border border-border bg-background p-0 text-foreground [box-shadow:0_24px_48px_-12px_rgb(0_0_0/40%)] open:flex open:flex-col backdrop:[background:none]"
      aria-label={props.title}
    >
      <header
        className="flex-none flex items-center gap-2 min-h-12 pt-0 pr-2 pb-0 pl-5 border-b border-border cursor-grab select-none"
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={drop}
        onPointerCancel={drop}
      >
        <h2 className="text-[14px] font-medium">{props.title}</h2>
        <span className="text-[12px] text-muted-foreground flex-1 min-w-0 overflow-hidden whitespace-nowrap">
          {props.note}
        </span>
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
      <div className="flex-1 overflow-auto">
        <div className="flex flex-col gap-6 max-w-256 my-0 mx-auto pt-6 pr-6 pb-12 pl-6">
          {props.children}
        </div>
      </div>
    </dialog>
  );
}
