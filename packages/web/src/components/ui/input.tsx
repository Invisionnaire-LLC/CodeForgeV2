import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A text field's look, shared by `Input`, `Textarea` and `NativeSelect` (decision 284). */
const fieldVariants = cva(
  "w-full rounded-sm border border-border bg-background font-sans text-[13px] leading-[normal] font-normal text-foreground",
  {
    variants: {
      size: { default: "px-2.5 py-1.5", sm: "px-2 py-1" },
      // Raised: the message box's look, for a field in a tile (decision 339).
      tone: {
        default: "",
        raised: "bg-popover outline-none focus:border-muted-foreground",
      },
    },
    defaultVariants: { size: "default", tone: "default" },
  },
);

type FieldLook = VariantProps<typeof fieldVariants>;

function Input({
  className,
  size,
  tone,
  ...props
}: Omit<ComponentProps<"input">, "size"> & FieldLook) {
  return (
    <input data-slot="input" className={cn(fieldVariants({ size, tone }), className)} {...props} />
  );
}

function Textarea({ className, size, tone, ...props }: ComponentProps<"textarea"> & FieldLook) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(fieldVariants({ size, tone }), className)}
      {...props}
    />
  );
}

/** The browser's own `<select>`, drawn as a field: its menu stays the system's. */
function NativeSelect({
  className,
  size,
  tone,
  ...props
}: Omit<ComponentProps<"select">, "size"> & FieldLook) {
  return (
    <select
      data-slot="native-select"
      className={cn(fieldVariants({ size, tone }), className)}
      {...props}
    />
  );
}

export { Input, NativeSelect, Textarea };
