import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A small round-ended label: a run's state, a tag, an account's status (shadcn's `Badge`). */
const variants = cva(
  "inline-block rounded-full border px-2 py-px text-[11px] text-muted-foreground border-border",
  {
    variants: {
      variant: {
        default: "",
        destructive: "border-destructive text-destructive",
        warning: "border-warning text-warning",
        success: "border-success text-success",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

type BadgeVariants = VariantProps<typeof variants>;

/** The badge's classes, for an element that only looks like one (a link). */
function badgeVariants(props?: BadgeVariants) {
  return cn(variants(props));
}

function Badge({ className, variant, ...props }: ComponentProps<"span"> & BadgeVariants) {
  return <span data-slot="badge" className={cn(variants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
