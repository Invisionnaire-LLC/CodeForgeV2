import type { ThreadStatus } from "@codeforge/contracts";
import { cn } from "~/lib/utils.ts";
import { t } from "../i18n/t.ts";

/** The dot's colour by the thread's status; the rest are idle grey. */
const DOT: Partial<Record<ThreadStatus, string>> = {
  running: "bg-primary [box-shadow:0_0_0_3px_color-mix(in_srgb,var(--accent)_25%,transparent)]",
  "needs-input": "bg-warning",
  error: "bg-destructive",
};

/** Status is shown by color and by an accessible label, never color alone. */
export function StatusDot(props: { status: ThreadStatus; className?: string }) {
  const label = t(`status.${props.status}`);
  return (
    <span
      className={cn("size-2 shrink-0 rounded-full bg-idle", DOT[props.status], props.className)}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}
