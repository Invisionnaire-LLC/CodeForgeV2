import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A page's own header (settings, scheduled tasks): its title, then the page's buttons. */
function PageHeader({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      data-slot="page-header"
      className={cn("flex min-h-13 flex-wrap items-center gap-2.5 px-5 pt-2.5", className)}
      {...props}
    />
  );
}

/** The page's title, on one line: a long one shortens. */
function PageTitle({ className, ...props }: ComponentProps<"h1">) {
  return (
    <h1
      data-slot="page-title"
      className={cn("m-0 min-w-0 truncate text-[16px] font-semibold", className)}
      {...props}
    />
  );
}

export { PageHeader, PageTitle };
