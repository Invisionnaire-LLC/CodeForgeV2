import { cva, type VariantProps } from "class-variance-authority";
import {
  type ComponentProps,
  createContext,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
} from "react";
import { cn } from "~/lib/utils.ts";

/**
 * Shows a native `<dialog>` as a modal while the component is mounted: the browser keeps focus
 * inside it and puts it above the page. Esc calls `onCancel` instead of closing it, so the owner
 * decides (decision 278).
 */
export function useModalDialog(ref: RefObject<HTMLDialogElement | null>, onCancel: () => void) {
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    const cancel = (event: Event) => {
      event.preventDefault();
      onCancel();
    };
    dialog.addEventListener("cancel", cancel);
    return () => dialog.removeEventListener("cancel", cancel);
  }, [ref, onCancel]);
}

const dialogVariants = cva(
  "max-h-[85vh] overflow-auto rounded-lg border border-border bg-card p-5 text-foreground backdrop:bg-black/35",
  {
    variants: { size: { default: "w-[min(520px,92vw)]", wide: "w-[min(760px,94vw)]" } },
    defaultVariants: { size: "default" },
  },
);

/** The id the dialog's title carries, which names the dialog. */
const TitleId = createContext<string | undefined>(undefined);

/** A modal dialog, open while it is mounted. Esc calls `onClose`. */
function Dialog({
  onClose,
  size,
  className,
  ...props
}: ComponentProps<"dialog"> & VariantProps<typeof dialogVariants> & { onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useModalDialog(ref, onClose);
  return (
    <TitleId value={titleId}>
      <dialog
        ref={ref}
        data-slot="dialog"
        aria-labelledby={titleId}
        className={cn(dialogVariants({ size }), className)}
        {...props}
      />
    </TitleId>
  );
}

function DialogTitle({ className, ...props }: ComponentProps<"h2">) {
  return (
    <h2
      id={useContext(TitleId)}
      data-slot="dialog-title"
      className={cn("mb-3 text-base", className)}
      {...props}
    />
  );
}

export { Dialog, DialogTitle };
