import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/*
 * A menu's parts, in shadcn's names, as plain elements (decision 278). Where a menu opens, how it
 * is placed and how the keys move through it stay with each menu: a context menu, a picker and a
 * board's add menu each do that their own way.
 */

/** The panel: a raised surface with a shadow. */
function DropdownMenuContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="menu"
      data-slot="dropdown-menu-content"
      className={cn(
        "flex flex-col rounded-[10px] border border-border bg-popover p-1 [box-shadow:0_8px_28px_rgb(0_0_0/24%)]",
        className,
      )}
      {...props}
    />
  );
}

const itemVariants = cva(
  // A menu sits on the raised surface, so its rows lighten from there, not to the page's hover.
  "cursor-pointer rounded-[6px] px-2 py-1.5 text-left text-[13px] hover:not-disabled:bg-[color-mix(in_srgb,var(--text)_8%,transparent)] disabled:cursor-default disabled:text-muted-foreground",
  {
    variants: { variant: { default: "", destructive: "text-destructive" } },
    defaultVariants: { variant: "default" },
  },
);

function DropdownMenuItem({
  className,
  variant,
  ...props
}: ComponentProps<"button"> & VariantProps<typeof itemVariants>) {
  return (
    <button
      type="button"
      role="menuitem"
      data-slot="dropdown-menu-item"
      data-variant={variant ?? "default"}
      className={cn(itemVariants({ variant }), className)}
      {...props}
    />
  );
}

/** An item's classes, for a row that is not a button (a listbox's option). */
function dropdownMenuItemVariants(props?: VariantProps<typeof itemVariants>) {
  return cn(itemVariants(props));
}

/** A quiet heading at the menu's top. */
function DropdownMenuLabel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="dropdown-menu-label"
      className={cn("px-2 pt-1 pb-1.5 text-[12px] text-muted-foreground", className)}
      {...props}
    />
  );
}

/** A line between groups of items. */
function DropdownMenuSeparator({ className, ...props }: ComponentProps<"hr">) {
  return (
    <hr
      data-slot="dropdown-menu-separator"
      className={cn("mx-0.5 my-1 h-px border-0 bg-border", className)}
      {...props}
    />
  );
}

export {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  dropdownMenuItemVariants,
};
