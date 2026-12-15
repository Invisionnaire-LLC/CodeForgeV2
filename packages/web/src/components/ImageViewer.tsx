import { createPortal } from "react-dom";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { t } from "../i18n/t.ts";

/**
 * One image larger, over the page (decisions 329 and 341). Esc, or a click on the image or beside
 * it, closes it. It is drawn at the end of the page, as a reply's image sits inside a paragraph.
 */
export function ImageViewer(props: {
  src: string | undefined;
  name: string;
  onClose(): void;
  onError?(): void;
}) {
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
    </Dialog>,
    document.body,
  );
}
