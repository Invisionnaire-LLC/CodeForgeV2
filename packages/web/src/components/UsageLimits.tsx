import type { InstanceView, UsageLimit } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { useShell } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";

/** A reset time in local time: "14:05" today, "Tue 14:05" within the week, else a date (S17). */
export function formatReset(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (new Date(now).toDateString() === date.toDateString()) return time;
  if (at - now < 6 * 24 * 60 * 60_000) {
    return `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
  }
  return `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

/** True once `at` has passed; re-renders the caller at that moment. */
export function usePassed(at: number | null | undefined): boolean {
  const [, setTick] = useState(0);
  const passed = at === null || at === undefined || at <= Date.now();
  useEffect(() => {
    if (passed || at === null || at === undefined) return;
    // Browsers cap timers near 24.8 days; a long wait re-arms on the next render.
    const timer = setTimeout(
      () => setTick((n) => n + 1),
      Math.min(at - Date.now() + 50, 2 ** 31 - 1),
    );
    return () => clearTimeout(timer);
  }, [at, passed]);
  return passed;
}

function windowName(limit: UsageLimit): string {
  const minutes = limit.windowMinutes;
  if (minutes === null) return t("limits.generic");
  if (minutes === 10_080) return t("limits.weekly");
  if (minutes % 1440 === 0) return t("limits.days", { count: minutes / 1440 });
  if (minutes % 60 === 0) return t("limits.hours", { count: minutes / 60 });
  return t("limits.minutes", { count: minutes });
}

/** Windows worth showing: the provider gave a share or says it is reached, and it has not reset. */
export function currentLimits(limits: readonly UsageLimit[], now: number) {
  return limits.filter(
    (l) => (l.usedPercent !== null || l.exceeded) && (l.resetAt === null || l.resetAt > now),
  );
}

function LimitMeter(props: { limit: UsageLimit; compact?: boolean }) {
  const { limit } = props;
  // A window whose reset passed is stale: never shown (05 rule 17).
  const reset = usePassed(limit.resetAt);
  if (limit.resetAt !== null && reset) return null;
  const used = limit.exceeded ? 100 : (limit.usedPercent ?? 0);
  // Amber at 20% remaining, red at 10% (10).
  const level = used >= 90 ? " meter-red" : used >= 80 ? " meter-amber" : "";
  const name = windowName(limit);
  const resets = limit.resetAt === null ? "" : formatReset(limit.resetAt);
  const title = limit.exceeded
    ? t("limits.exceeded", { window: name, time: resets })
    : limit.resetAt === null
      ? t("limits.tooltipNoReset", { window: name, used })
      : t("limits.tooltip", { window: name, used, time: resets });
  return (
    <span className={`context-meter limit-meter${level}`} title={title}>
      <span className="context-label small muted">{name}</span>
      <span className="meter" aria-hidden="true">
        <span className="meter-fill" style={{ width: `${used}%` }} />
      </span>
      <span className="small">{props.compact ? `${used}%` : title}</span>
    </span>
  );
}

/** The account's usage windows, where the provider reports them (05 rule 17, 10). */
export function LimitMeters(props: { instance: InstanceView | undefined; compact?: boolean }) {
  const shown = currentLimits(props.instance?.limits ?? [], Date.now());
  if (shown.length === 0) return null;
  return (
    <span className="limit-meters">
      {shown.map((limit) => (
        <LimitMeter key={limit.id} limit={limit} {...(props.compact ? { compact: true } : {})} />
      ))}
    </span>
  );
}

/**
 * Every account in use with its usage windows (decision 208): the Limits tab of the Usage
 * window. `full` spells each window out; without it only the share used shows.
 */
export function AccountsUsage(props: { full?: boolean }) {
  const instances = useShell((s) => s.instances).filter((i) => i.enabled);
  if (instances.length === 0)
    return <p className="small muted usage-none">{t("usage.noAccounts")}</p>;
  return (
    <ul className="usage-accounts">
      {instances.map((instance) => (
        <li key={instance.id} className="usage-account">
          <span className="usage-account-name">
            <ProviderIcon kind={instance.kind} size={14} />
            {instance.label}
          </span>
          {currentLimits(instance.limits, Date.now()).length > 0 ? (
            <LimitMeters instance={instance} {...(props.full ? {} : { compact: true })} />
          ) : (
            <span className="small muted">{t("usage.none")}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
