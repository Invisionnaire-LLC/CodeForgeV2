import { cn } from "~/lib/utils.ts";

/**
 * A command list in a dialog: the palette and the theme picker (shadcn's `Command`). Each keeps
 * its own keys and filtering; the look is shared.
 */
export const COMMAND_DIALOG =
  "mt-[12vh] min-h-0 w-[min(560px,92vw)] flex-col gap-1.5 rounded-lg border border-border bg-card p-2 text-foreground open:flex backdrop:bg-[rgb(0_0_0/30%)]";

export const COMMAND_LIST = "m-0 max-h-[50vh] list-none overflow-auto p-0";

/** One entry, lit while it is the one Enter would pick. */
export function commandItemClass(active: boolean) {
  return cn(
    "flex w-full cursor-pointer items-center justify-between gap-3 rounded-[6px] border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-inherit",
    active && "bg-secondary",
  );
}
