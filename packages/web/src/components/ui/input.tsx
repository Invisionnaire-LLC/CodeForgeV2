import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A text field's look, shared by `Input`, `Textarea` and `NativeSelect` (decision 284). */
const fieldVariants = cva(
  "w-full rounded-sm border border-border bg-background font-sans text-[13px] leading-[normal] font-normal text-foreground",
  {
    variants: {
      size: { default: "px-2.5 py-1.5", sm: "px-2 py-1" },
    },
    defaultVariants: { size: "default" },
  },
);

type FieldSize = VariantProps<typeof fieldVariants>;

function Input({ className, size, ...props }: Omit<ComponentProps<"input">, "size"> & FieldSize) {
  return <input data-slot="input" className={cn(fieldVariants({ size }), className)} {...props} />;
}

function Textarea({ className, size, ...props }: ComponentProps<"textarea"> & FieldSize) {
  return (
    <textarea data-slot="textarea" className={cn(fieldVariants({ size }), className)} {...props} />
  );
}

/** The browser's own `<select>`, drawn as a field: its menu stays the system's. */
function NativeSelect({
  className,
  size,
  ...props
}: Omit<ComponentProps<"select">, "size"> & FieldSize) {
  return (
    <select
      data-slot="native-select"
      className={cn(fieldVariants({ size }), className)}
      {...props}
    />
  );
}

export { Input, NativeSelect, Textarea };
