import { type ReactNode, useEffect, useRef } from "react";
import { DropdownMenuContent, dropdownMenuItemVariants } from "~/components/ui/dropdown-menu.tsx";
import { cn } from "~/lib/utils.ts";

export const COMPLETION_MENU_ID = "completion-menu";
/** The id of an option, for the text box's `aria-activedescendant`. */
export const completionOptionId = (index: number) => `completion-option-${index}`;

/**
 * What the word being typed offers, over the composer: files after an `@`, skills after a `/`.
 * The text box keeps the focus and the keys; this only shows the choices and takes a click.
 */
export function CompletionMenu(props: {
  label: string;
  options: readonly { key: string; icon: ReactNode; name: string; detail: string }[];
  active: number;
  onPick(index: number): void;
  onHover(index: number): void;
}) {
  const list = useRef<HTMLDivElement>(null);
  // The option the keys moved to stays in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the active option changes
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [props.active]);
  return (
    <DropdownMenuContent
      ref={list}
      id={COMPLETION_MENU_ID}
      className="absolute bottom-[calc(100%+6px)] -left-px z-6 m-0 max-h-66 w-[min(560px,100%)] overflow-y-auto"
      role="listbox"
      aria-label={props.label}
    >
      {props.options.map((option, index) => (
        <div
          key={option.key}
          id={completionOptionId(index)}
          role="option"
          tabIndex={-1}
          aria-selected={index === props.active}
          title={option.detail || undefined}
          className={cn(
            dropdownMenuItemVariants(),
            "flex cursor-pointer items-center gap-2 aria-selected:bg-[color-mix(in_srgb,var(--text)_11%,transparent)] [&>svg]:flex-none [&>svg]:text-muted-foreground",
          )}
          // The press must not take the focus from the text box.
          onPointerDown={(e) => e.preventDefault()}
          onPointerMove={() => props.onHover(index)}
          onClick={() => props.onPick(index)}
          onKeyDown={(e) => {
            if (e.key === "Enter") props.onPick(index);
          }}
        >
          {option.icon}
          <span className="flex-none max-w-[60%] overflow-hidden text-ellipsis whitespace-nowrap">
            {option.name}
          </span>
          {option.detail && (
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[12px] text-muted-foreground">
              {option.detail}
            </span>
          )}
        </div>
      ))}
    </DropdownMenuContent>
  );
}
