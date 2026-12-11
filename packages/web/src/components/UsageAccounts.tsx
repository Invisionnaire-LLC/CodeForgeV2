import type { UsageLimit } from "@codeforge/contracts";
import { Gauge, TrendingDown, TrendingUp } from "lucide-react";
import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { kindLabel } from "./settings/kinds.ts";
import { currentLimits, formatReset, usePassed, windowName } from "./UsageLimits.tsx";
import { limitPace, usageColors } from "./usageView.ts";

const PACE = { ahead: TrendingUp, on: Gauge, under: TrendingDown };

/** "in 3 hours", "in 2 days": how long until `at`, in the reader's language. */
function until(at: number, now: number): string {
  const minutes = Math.max(1, Math.round((at - now) / 60_000));
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "always" });
  if (minutes < 60) return format.format(minutes, "minute");
  if (minutes < 48 * 60) return format.format(Math.round(minutes / 60), "hour");
  return format.format(Math.round(minutes / 1440), "day");
}

/**
 * One usage window: its name, the share used and left, whether spending runs ahead of the
 * window's time, and when it resets, over a bar with a mark where the window's time stands.
 */
function LimitRow(props: { limit: UsageLimit; color: string | undefined }) {
  const { limit } = props;
  // A window whose reset passed is stale: never shown (05 rule 17).
  const reset = usePassed(limit.resetAt);
  if (limit.resetAt !== null && reset) return null;
  const now = Date.now();
  const used = Math.round(limit.exceeded ? 100 : (limit.usedPercent ?? 0));
  const pace = limitPace(limit, now);
  const Icon = pace ? PACE[pace.pace] : null;
  const elapsed = pace ? Math.round(pace.elapsed * 100) : null;
  const name = windowName(limit);
  // Amber at 20% remaining, red at 10% (10).
  const color = used >= 90 ? "var(--danger)" : used >= 80 ? "var(--warning)" : props.color;
  const about = [
    limit.resetAt === null
      ? t("limits.tooltipNoReset", { window: name, used })
      : t("limits.tooltip", { window: name, used, time: formatReset(limit.resetAt, now) }),
    elapsed === null ? "" : t("usage.elapsed", { elapsed }),
  ].join(" ");
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[12px] tabular-nums [&>strong]:text-[14px] [&>strong]:font-medium">
        <strong>{name}</strong>
        <span>{t("usage.used", { used })}</span>
        <span className="text-muted-foreground">{t("usage.left", { left: 100 - used })}</span>
        <span className="text-muted-foreground flex items-baseline gap-2 flex-wrap tabular-nums ml-auto">
          {pace && Icon && (
            <span role="img" title={t(`usage.pace.${pace.pace}`)}>
              <Icon size={13} aria-hidden="true" />
            </span>
          )}
          {limit.resetAt !== null && t("usage.resets", { when: until(limit.resetAt, now) })}
        </span>
      </div>
      <div
        className="relative h-6 before:absolute before:inset-x-0 before:inset-y-1.5 before:rounded-[6px] before:bg-accent"
        title={about}
      >
        <span
          className="absolute inset-[6px_0] rounded-[6px] bg-current right-auto"
          style={{ width: `${used}%`, color }}
        />
        {elapsed !== null && (
          <span
            className="absolute inset-[0_auto] w-0.5 ml-[-1px] bg-foreground [box-shadow:0_0_0_3px_var(--bg)]"
            style={{ left: `${elapsed}%` }}
          />
        )}
      </div>
    </div>
  );
}

/**
 * The Usage window's Limits tab (decisions 208, 232): the accounts in use under their provider,
 * each a card with its usage windows.
 */
export function UsageAccounts() {
  const instances = useShell((s) => s.instances).filter((i) => i.enabled);
  if (instances.length === 0)
    return <p className="text-[12px] text-muted-foreground">{t("usage.noAccounts")}</p>;
  const kinds = [...new Set(instances.map((i) => i.kind))];
  const colors = usageColors(kinds);
  return kinds.map((kind) => (
    <section key={kind} className="flex flex-col gap-3">
      <h3 className="text-[14px] font-medium m-0 inline-flex items-center gap-1.5">
        <ProviderIcon kind={kind} size={16} />
        {kindLabel(kind)}
      </h3>
      {instances
        .filter((instance) => instance.kind === kind)
        .map((instance) => {
          const color = instance.accentColor ?? colors[kind];
          const shown = currentLimits(instance.limits, Date.now());
          return (
            <div
              key={instance.id}
              className="flex flex-col gap-3 p-4 border border-border rounded-sm"
            >
              <span className="whitespace-nowrap flex items-center gap-1.5">
                <span className="flex-none w-2 h-2 rounded-[50%] bg-current" style={{ color }} />
                <strong>{instance.label}</strong>
              </span>
              {shown.length === 0 ? (
                <span className="text-[12px] text-muted-foreground">{t("usage.none")}</span>
              ) : (
                shown.map((limit) => <LimitRow key={limit.id} limit={limit} color={color} />)
              )}
            </div>
          );
        })}
    </section>
  ));
}
