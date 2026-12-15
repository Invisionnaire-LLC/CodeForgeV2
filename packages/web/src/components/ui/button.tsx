import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/**
 * CodeForge's buttons, in shadcn's shape (decision 283). A plain `<button>`: it keeps the native
 * `type` (submit inside a form), as the buttons it replaced did.
 */
const variants = cva(
  "cursor-pointer transition-colors duration-120 disabled:cursor-default [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "no-underline rounded-sm border border-border bg-card font-medium hover:not-disabled:bg-accent disabled:opacity-50",
        primary:
          "no-underline rounded-sm border border-foreground bg-foreground font-semibold text-card hover:not-disabled:opacity-88 disabled:opacity-50",
        quiet:
          "no-underline rounded-sm border border-transparent bg-card font-medium hover:not-disabled:bg-accent disabled:opacity-50",
        // The message box's own controls, and those of a tile (decision 339).
        filled:
          "no-underline rounded-sm border border-transparent bg-secondary font-medium hover:not-disabled:opacity-88 disabled:opacity-50",
        destructive:
          "no-underline rounded-sm border border-destructive bg-card font-medium text-destructive hover:not-disabled:bg-destructive-surface disabled:opacity-50",
        ghost:
          "no-underline rounded-[7px] border-0 bg-transparent text-muted-foreground hover:not-disabled:bg-accent hover:not-disabled:text-foreground disabled:opacity-40 aria-expanded:bg-accent aria-expanded:text-foreground",
        link: "border-0 bg-transparent text-primary",
      },
      size: {
        default: "px-3 py-[5px] text-[13px]",
        sm: "px-2.5 py-[3px] text-[12px]",
        icon: "inline-flex size-7 flex-none items-center justify-center text-base leading-none",
        "icon-sm":
          "inline-flex size-6 flex-none items-center justify-center text-[13px] leading-none",
      },
    },
    compoundVariants: [
      // A link keeps the text around it: its size only says how it sits in a row of buttons.
      { variant: "link", size: ["default", "sm"], className: "px-1 py-0 text-[length:inherit]" },
    ],
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonVariants = VariantProps<typeof variants>;
type ButtonProps = ComponentProps<"button"> & ButtonVariants;

/** The button's classes, for an element that only looks like one (a link). */
function buttonVariants(props?: ButtonVariants) {
  return cn(variants(props));
}

function Button({ className, variant, size, ...props }: ButtonProps) {
  return (
    <button data-slot="button" className={cn(variants({ variant, size }), className)} {...props} />
  );
}

export { Button, buttonVariants };
