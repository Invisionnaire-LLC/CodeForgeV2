import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "~/lib/utils.ts";

/**
 * A tab: a tile's modules, the Usage window's views, a choice of icon set (shadcn's
 * `TabsTrigger`). The tab lists keep their own roles and keys, so only the look is shared.
 */
const variants = cva(
  "inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-[6px] border-0 bg-transparent px-[9px] py-1 text-[12.5px] font-medium text-muted-foreground select-none",
  {
    variants: { active: { true: "bg-secondary text-foreground", false: "" } },
    defaultVariants: { active: false },
  },
);

function tabTriggerVariants(props?: VariantProps<typeof variants>) {
  return cn(variants(props));
}

export { tabTriggerVariants };
