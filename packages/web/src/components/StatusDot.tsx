import type { ThreadStatus } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";

/** Status is shown by color and by an accessible label, never color alone. */
export function StatusDot(props: { status: ThreadStatus }) {
  const label = t(`status.${props.status}`);
  return (
    <span
      className={`status-dot status-${props.status}`}
      role="img"
      aria-label={label}
      title={label}
    />
  );
}
