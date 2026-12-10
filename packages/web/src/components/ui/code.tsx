import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/** Text from a program, kept as it came: a command's output, a diff, a file's preview. */
function CodeFrame({ className, ...props }: ComponentProps<"pre">) {
  return (
    <pre
      data-slot="code-frame"
      className={cn(
        "mx-0 mt-1.5 mb-0 max-h-80 overflow-auto rounded-[6px] border border-border bg-background px-2.5 py-2 whitespace-pre [font:12px/1.45_var(--font-code)]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A command as it was typed: a script keeps its lines, and a long one scrolls in place instead of
 * filling the page (decision 225).
 */
function CodeLine({ className, ...props }: ComponentProps<"code">) {
  return (
    <code
      data-slot="code-line"
      className={cn(
        "block max-h-42 overflow-auto whitespace-pre-wrap wrap-anywhere [font:12.5px/1.45_var(--font-code)]",
        className,
      )}
      {...props}
    />
  );
}

export { CodeFrame, CodeLine };
