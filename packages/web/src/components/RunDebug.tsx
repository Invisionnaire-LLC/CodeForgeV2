import type { ItemView, RunView } from "@codeforge/contracts";
import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { debugRows } from "./runDebug.ts";
import { useDisplayPrefs } from "./useDisplayPrefs.ts";

/**
 * Debug mode: under a run, what answered it and how (decision 213). The text can be selected, so
 * it can be pasted into a report.
 */
export function RunDebug(props: { run: RunView; usage: ItemView | null }) {
  const on = useDisplayPrefs((s) => s.debug);
  const thread = useShell((s) => s.threads[props.run.threadId]);
  const instances = useShell((s) => s.instances);
  if (!on || props.run.startedAt === null) return null;
  const instance = instances.find((i) => i.id === thread?.instanceId);
  const reported = props.usage?.payload.debug;
  const rows = debugRows({
    reported:
      typeof reported === "object" && reported ? (reported as Record<string, unknown>) : null,
    agentMs:
      typeof props.usage?.payload.durationMs === "number" ? props.usage.payload.durationMs : null,
    account: instance
      ? { label: instance.label, kind: instance.kind, homeDir: instance.homeDir }
      : null,
    asked: {
      model: thread?.modelSelection.model ?? null,
      effort: thread?.modelSelection.effort ?? null,
    },
    run: props.run,
  });
  return (
    <dl
      className="mx-0 mt-1 mb-1.5 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-[3px] rounded-[8px] border border-dashed border-border px-2.5 py-2 [font:11.5px/1.45_var(--font-code)] select-text *:contents [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground"
      aria-label={t("debug.title")}
    >
      {rows.map((row) => (
        <div key={row.label}>
          <dt>{t(row.label)}</dt>
          <dd className={row.warn ? "text-warning" : undefined}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
