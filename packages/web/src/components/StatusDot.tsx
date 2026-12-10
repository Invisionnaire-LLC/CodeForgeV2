import type { ThreadStatus } from "@codeforge/contracts";
import { cn } from "~/lib/utils.ts";
import { t } from "../i18n/t.ts";

/** Status is shown by color and by an accessible label, never color alone. */
export function StatusDot(props: { status: ThreadStatus; className?: string }) {
  const label = t(`status.${props.status}`);
  return (
    <span
      className={cn("status-dot", `status-${props.status}`, props.className)}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}
