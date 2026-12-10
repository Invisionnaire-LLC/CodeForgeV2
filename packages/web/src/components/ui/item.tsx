import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A list of items: accounts, devices, themes, settings (shadcn's `ItemGroup`). */
function ItemGroup({ className, ...props }: ComponentProps<"ul">) {
  return (
    <ul
      data-slot="item-group"
      className={cn("m-0 mt-3 flex list-none flex-col gap-2.5 p-0", className)}
      {...props}
    />
  );
}

/** One framed row of a list: what it is on the left, its controls on the right. */
function Item({ className, ...props }: ComponentProps<"li">) {
  return (
    <li
      data-slot="item"
      className={cn(
        "flex justify-between gap-4 rounded-sm border border-border px-3.5 py-3",
        className,
      )}
      {...props}
    />
  );
}

/** An item's name, with its marks beside it; a span inside a label. */
function ItemTitle({
  as: Tag = "div",
  className,
  ...props
}: ComponentProps<"div"> & { as?: "div" | "span" | undefined }) {
  return (
    <Tag data-slot="item-title" className={cn("flex items-center gap-2.5", className)} {...props} />
  );
}

/** An item's facts, each name over against its value. */
function ItemFacts({ className, ...props }: ComponentProps<"dl">) {
  return (
    <dl
      data-slot="item-facts"
      className={cn(
        "mx-0 mt-2 mb-0 grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { Item, ItemFacts, ItemGroup, ItemTitle };
