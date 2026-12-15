import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { t } from "../i18n/t.ts";
import type { ImageViewerProps } from "./ImageViewer.tsx";

/**
 * One image larger, over the page (decisions 329 and 341). Esc, or a click on the image or beside
 * it, closes it. It is drawn at the end of the page, as a reply's image sits inside a paragraph.
 * With `among`, the arrow keys and two buttons go through the images shown together, round and
 * round (decision 344).
 */
export function ImageViewerDialog(props: ImageViewerProps) {
  const { among } = props;
  const step =
    among && among.keys.length > 1
      ? (by: 1 | -1) => {
          const next = among.keys.at((among.keys.indexOf(among.at) + by) % among.keys.length);
          if (next !== undefined) among.show(next);
        }
      : null;
  // On the window, as a click beside the buttons can leave the focus outside them.
  useEffect(() => {
    if (!step) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      step(event.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  return createPortal(
    <Dialog
      onClose={props.onClose}
      className="w-[fit-content] max-w-[94vw] max-h-[94vh] p-1.5 backdrop:bg-black/60"
      // A click on the backdrop lands on the dialog itself.
      onClick={(event) => {
        if (event.target === event.currentTarget) props.onClose();
      }}
    >
      <DialogTitle className="sr-only">{props.name}</DialogTitle>
      <button
        type="button"
        className="block cursor-zoom-out border-0 bg-transparent p-0"
        aria-label={t("item.imageClose")}
        onClick={props.onClose}
      >
        <img
          src={props.src}
          alt={props.name}
          className="block max-w-full rounded-sm"
          style={{ maxHeight: "90vh" }}
          onError={props.onError}
        />
      </button>
      {step &&
        ([-1, 1] as const).map((by) => {
          const label = t(by < 0 ? "item.imagePrevious" : "item.imageNext");
          const Icon = by < 0 ? ChevronLeft : ChevronRight;
          return (
            <Button
              key={by}
              type="button"
              variant="filled"
              size="icon"
              className="fixed"
              // At the window's sides, so they stay put as the images change size.
              style={{ top: "calc(50% - 14px)", [by < 0 ? "left" : "right"]: 12 }}
              aria-label={label}
              title={label}
              onClick={() => step(by)}
            >
              <Icon size={18} aria-hidden="true" />
            </Button>
          );
        })}
    </Dialog>,
    document.body,
  );
}
