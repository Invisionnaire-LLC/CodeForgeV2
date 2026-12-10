import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/**
 * A notice in the flow of a page or a thread: a line marked at its left edge by its level
 * (shadcn's `Alert`). A server notice names its level, so an unknown one reads as info.
 */
const variants = cva(
  "my-1.5 flex items-center gap-2.5 rounded-sm border-l-3 border-solid px-2.5 py-1.5 text-[13px]",
  {
    variants: {
      variant: {
        info: "border-l-idle bg-[color-mix(in_srgb,var(--idle)_10%,var(--card))]",
        warning: "border-l-warning bg-[color-mix(in_srgb,var(--warning)_10%,var(--card))]",
        error: "border-l-destructive bg-destructive-surface",
      },
    },
    defaultVariants: { variant: "info" },
  },
);

type AlertVariant = NonNullable<VariantProps<typeof variants>["variant"]>;

/** A level as a server notice gives it, as one of the alert's variants. */
function alertVariant(level: string): AlertVariant {
  return level === "warning" || level === "error" ? level : "info";
}

type AlertProps = { variant?: AlertVariant } & (
  | ({ as?: "div" } & ComponentProps<"div">)
  | ({ as: "p" } & ComponentProps<"p">)
);

function Alert({ className, variant, as, ...props }: AlertProps) {
  const Tag = as ?? "div";
  return (
    <Tag
      data-slot="alert"
      className={cn(variants({ variant }), className)}
      {...(props as ComponentProps<"div">)}
    />
  );
}

export { Alert, alertVariant };
