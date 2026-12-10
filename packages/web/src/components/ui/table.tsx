import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** A table of rows parted by hairlines (shadcn's `Table`, without its scrolling wrapper). */
function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    <table
      data-slot="table"
      className={cn("w-full border-collapse text-[13px]", className)}
      {...props}
    />
  );
}

const cell = "border-b border-border px-2 py-1.5 text-left";

/** A column's heading. */
function TableHead({ className, ...props }: ComponentProps<"th">) {
  return <th data-slot="table-head" className={cn(cell, className)} {...props} />;
}

function TableCell({ className, ...props }: ComponentProps<"td">) {
  return <td data-slot="table-cell" className={cn(cell, className)} {...props} />;
}

export { Table, TableCell, TableHead };
