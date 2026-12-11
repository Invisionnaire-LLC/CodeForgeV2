import type { ComponentProps } from "react";
import { cn } from "~/lib/utils.ts";

/**
 * A checkbox drawn as an on/off switch (shadcn's `Switch`), on the browser's own checkbox, so it
 * keeps its keys and form behaviour.
 */
function Switch({ className, ...props }: Omit<ComponentProps<"input">, "type" | "role">) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      aria-checked={props.checked ?? false}
      data-slot="switch"
      className={cn(
        "relative m-0 h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-[10px] bg-secondary transition-[background] duration-150",
        "before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:transition-transform before:duration-150 before:[box-shadow:0_1px_2px_rgb(0_0_0/0.3)]",
        "checked:bg-primary checked:before:translate-x-4 disabled:cursor-default disabled:opacity-50",
        className,
      )}
    />
  );
}

export { Switch };
