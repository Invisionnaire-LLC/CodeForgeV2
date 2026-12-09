import type { InstanceView, ThreadView, UsageLimit, UsageSummary } from "@codeforge/contracts";
import { Fragment, useEffect, useState } from "react";
import { useClient } from "../client.tsx";
import { useRegistry } from "../commands/registry.ts";
import { compactCount, t } from "../i18n/t.ts";
import { until } from "./UsageAccounts.tsx";
import { currentLimits, formatReset, usePassed, windowName } from "./UsageLimits.tsx";
import { chartAreas, limitPace, shortCount, usageSeries, usageTotals } from "./usageView.ts";

/** How often the module asks for the past day again while it is on the board. */
const REFRESH_MS = 2 * 60_000;
const SPARK_W = 100;
const SPARK_H = 28;

/** The grid: name, bar, share, detail. Inline, as the stylesheet is at its budget. */
const GRID = {
  display: "grid",
  gridTemplateColumns: "auto 1fr auto auto",
  alignItems: "center",
  columnGap: 10,
  containerType: "inline-size",
} as const;
const LEAD = {
  gridColumn: "1 / -1",
  display: "flex",
  alignItems: "center",
  gap: 12,
  marginBottom: 4,
  padding: 0,
  border: 0,
  background: "none",
  color: "inherit",
  textAlign: "left",
  cursor: "pointer",
} as const;

const money = (usd: number) =>
  usd.toLocaleString(undefined, { style: "currency", currency: "USD" });
/** Amber at 20% remaining, red at 10% (10); else the accent. */
const ink = (used: number) =>
  used >= 90 ? "var(--danger)" : used >= 80 ? "var(--warning)" : "var(--accent)";

/** One row of the grid: name, bar, share and a muted detail. */
function Row(props: {
  name: string;
  used: number;
  value: string;
  detail: string;
  title: string;
  tick?: number | null;
}) {
  return (
    <Fragment>
      <span className="small muted">{props.name}</span>
      <span className="limit-bar" title={props.title}>
        <span className="limit-fill" style={{ width: `${props.used}%`, color: ink(props.used) }} />
        {props.tick != null && <span className="limit-tick" style={{ left: `${props.tick}%` }} />}
      </span>
      <span className="small usage-num">{props.value}</span>
      <span className="small muted glance-when">{props.detail}</span>
    </Fragment>
  );
}

function LimitRow(props: { limit: UsageLimit }) {
  const { limit } = props;
  // A window whose reset passed is stale: never shown (05 rule 17).
  const reset = usePassed(limit.resetAt);
  if (limit.resetAt !== null && reset) return null;
  const now = Date.now();
  const used = Math.round(limit.exceeded ? 100 : (limit.usedPercent ?? 0));
  const pace = limitPace(limit, now);
  const name = windowName(limit);
  return (
    <Row
      name={name}
      used={used}
      value={`${used}%`}
      detail={limit.resetAt === null ? "" : until(limit.resetAt, now, "narrow")}
      title={
        limit.resetAt === null
          ? t("limits.tooltipNoReset", { window: name, used })
          : t("limits.tooltip", { window: name, used, time: formatReset(limit.resetAt, now) })
      }
      tick={pace ? Math.round(pace.elapsed * 100) : null}
    />
  );
}

/** The past day's spend and a line of it by hour; asks again every few minutes. */
function useDay(): UsageSummary | null {
  const client = useClient();
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  useEffect(() => {
    let live = true;
    const ask = () =>
      client
        .call("usage.summary", { days: 1, tzOffsetMinutes: new Date().getTimezoneOffset() })
        .then(
          (result) => {
            if (live) setSummary(result as UsageSummary);
          },
          // The Usage window says what went wrong; here the figure just stays as it was.
          () => {},
        );
    void ask();
    const timer = setInterval(ask, REFRESH_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [client]);
  return summary;
}

/**
 * The Usage & context module (decisions 252, 253): what the agents cost over the past day with a
 * small line of it, which opens the Usage window, then the thread's context, always, and its
 * account's limits as bars.
 */
export function UsageGlance(props: { thread: ThreadView; instance: InstanceView | undefined }) {
  const summary = useDay();
  const open = useRegistry((s) => s.handlers["usage.open"]?.at(-1));
  const now = Date.now();
  const totals = summary ? usageTotals(summary.buckets) : null;
  const providers = summary ? [...new Set(summary.buckets.map((b) => b.provider))] : [];
  const series = summary
    ? usageSeries(summary, now, "cost", providers).map((row) => [
        row.values.reduce((a, b) => a + b, 0),
      ])
    : [];
  const [spark] = chartAreas(
    series,
    Math.max(0, ...series.map((row) => row[0] ?? 0)),
    SPARK_W,
    SPARK_H,
  );
  const context = props.thread.context;
  const share = context?.limit
    ? Math.min(100, Math.round((context.used / context.limit) * 100))
    : 0;
  const limits = currentLimits(props.instance?.limits ?? [], now);
  return (
    <div className="module-pad" style={GRID}>
      <button
        type="button"
        style={LEAD}
        title={t("glance.open")}
        disabled={!open}
        onClick={() => open?.run()}
      >
        <span className="usage-lead">
          <strong className="usage-figure" style={{ fontSize: 22 }}>
            {totals ? money(totals.costUsd) : "–"}
          </strong>
          <span className="small muted">
            {t("glance.past", { tokens: totals ? shortCount(totals.tokens) : "–" })}
          </span>
        </span>
        <span
          className="usage-area"
          style={{ height: 32, color: "var(--accent)" }}
          aria-hidden="true"
        >
          {spark && (
            <svg
              viewBox={`0 0 ${SPARK_W} ${SPARK_H}`}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path className="usage-fill" d={spark.area} />
              <path d={spark.line} />
            </svg>
          )}
        </span>
      </button>
      {/* Always a row: the module is the thread's context too, reported or not yet. */}
      {context ? (
        <Row
          name={t("context.label")}
          used={share}
          value={context.limit ? `${share}%` : compactCount(context.used)}
          detail={
            context.limit ? `${compactCount(context.used)} / ${compactCount(context.limit)}` : ""
          }
          title={t("context.tooltip", {
            used: context.used.toLocaleString(),
            limit: context.limit ? context.limit.toLocaleString() : "?",
          })}
        />
      ) : (
        <Row
          name={t("context.label")}
          used={0}
          value="–"
          detail={t("glance.contextNone")}
          title={t("glance.contextNone")}
        />
      )}
      {limits.map((limit) => (
        <LimitRow key={limit.id} limit={limit} />
      ))}
    </div>
  );
}
