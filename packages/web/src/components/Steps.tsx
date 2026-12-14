import { Check, Minus, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "~/lib/utils.ts";
import type { MessageKey } from "../i18n/en.ts";
import { t } from "../i18n/t.ts";
import type { StepState } from "./workSteps.ts";

/** What a screen reader hears for each mark; a finished thought says nothing. */
const STATE_LABEL: Record<StepState, MessageKey | null> = {
  done: "item.stepDone",
  running: "item.commandRunning",
  failed: "item.failed",
  stopped: "run.interrupted",
  pending: "item.stepPending",
  thought: null,
};

/** A step's mark on the rail: a filled check, a turning ring, a cross, a dash, an empty ring. */
function StepNode(props: { state: StepState }) {
  const { state } = props;
  const label = STATE_LABEL[state];
  const glyph = { size: 11, strokeWidth: 3, "aria-hidden": true } as const;
  return (
    <span
      className={cn(
        "relative flex size-4 flex-none items-center justify-center rounded-full",
        state === "done" && "bg-success text-background",
        state === "failed" && "bg-destructive text-background",
        state === "stopped" && "border-[1.5px] border-muted-foreground text-muted-foreground",
        state === "pending" && "border-[1.5px] border-border",
        state === "running" &&
          "step-running border-[1.5px] border-[color-mix(in_srgb,var(--accent)_30%,transparent)] [border-top-color:var(--accent)]",
      )}
      title={label ? t(label) : undefined}
    >
      {state === "done" && <Check {...glyph} />}
      {state === "failed" && <X {...glyph} />}
      {state === "stopped" && <Minus {...glyph} strokeWidth={2.5} />}
      {state === "thought" && (
        <span className="size-1.5 rounded-full bg-muted-foreground opacity-60" />
      )}
      {label && <span className="sr-only">{t(label)}</span>}
    </span>
  );
}

/** A rail of steps, each with its mark, joined by a line (decision 326). */
export function StepRail({ className, ...props }: ComponentProps<"ol">) {
  return <ol className={cn("m-0 list-none p-0", className)} {...props} />;
}

/**
 * One step: its mark beside the row it belongs to, and the line down to the next mark, green
 * once this step is done. The mark sits level with the row's first line (13px text at 1.5, its
 * 3px padding and 2px margin), whatever opens under it.
 */
export function Step(props: { state: StepState; children: ReactNode }) {
  return (
    <li className="group/step relative flex gap-2">
      <span className="flex h-[29.5px] w-4 flex-none items-center justify-center">
        <StepNode state={props.state} />
      </span>
      <div className="min-w-0 flex-1">{props.children}</div>
      <span
        aria-hidden="true"
        className={cn(
          "absolute top-[24px] -bottom-[5px] left-[7.5px] w-px group-last/step:hidden",
          props.state === "done" ? "bg-success" : "bg-border",
        )}
      />
    </li>
  );
}
