import { ServiceCallError } from "@codeforge/client-runtime";
import type { UsageSummary } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { useClient, useShell } from "../client.tsx";
import { compactCount, errorText, t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { Dialog } from "./Dialog.tsx";
import { AccountsUsage } from "./UsageLimits.tsx";
import { type UsageMetric, usageBreakdown, usageSeries, usageTotals } from "./usageView.ts";

const TABS = ["cost", "tokens", "limits"] as const;
const PERIODS = [1, 7, 30, 90] as const;

const money = (usd: number) =>
  usd.toLocaleString(undefined, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd >= 100 ? 0 : 2,
  });

/** A few choices in a row, one of them pressed. */
function Choice<T extends string | number>(props: {
  label: string;
  value: T;
  options: readonly T[];
  text(option: T): string;
  onChange(option: T): void;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of toggle buttons, not a form's fieldset
    <div className="board-tabs" role="group" aria-label={props.label}>
      {props.options.map((option) => (
        <button
          key={option}
          type="button"
          className={`board-tab${option === props.value ? " board-tab-active" : ""}`}
          aria-pressed={option === props.value}
          onClick={() => props.onChange(option)}
        >
          {props.text(option)}
        </button>
      ))}
    </div>
  );
}

function Tile(props: { label: string; value: string }) {
  return (
    <div className="usage-tile">
      <span className="small muted">{props.label}</span>
      <strong>{props.value}</strong>
    </div>
  );
}

/**
 * One bar per hour or day. The whole column answers the pointer, and the caption above reads
 * out the bar under it.
 */
function Chart(props: {
  series: { at: number; value: number }[];
  hourly: boolean;
  caption: string;
  format(value: number): string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...props.series.map((point) => point.value));
  const when = (at: number) =>
    props.hourly
      ? new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric" })
      : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const point = hover === null ? undefined : props.series[hover];
  const first = props.series[0];
  const last = props.series.at(-1);
  return (
    <figure className="usage-chart">
      <figcaption className="small muted">
        {point
          ? t("usage.point", { when: when(point.at), value: props.format(point.value) })
          : props.caption}
      </figcaption>
      <div
        className="usage-bars"
        role="img"
        aria-label={props.caption}
        onMouseLeave={() => setHover(null)}
      >
        {props.series.map((p, index) => (
          // biome-ignore lint/a11y/noStaticElementInteractions: the pointer's readout; the lists below carry the figures
          <span
            key={p.at}
            className={`usage-col${index === hover ? " is-hover" : ""}`}
            onMouseEnter={() => setHover(index)}
          >
            {p.value > 0 && (
              <span
                className="usage-fill"
                style={{ height: `max(2px, ${(p.value / max) * 100}%)` }}
              />
            )}
          </span>
        ))}
      </div>
      {first && last && (
        <div className="usage-axis small muted">
          <span>{when(first.at)}</span>
          <span>{when(last.at)}</span>
        </div>
      )}
    </figure>
  );
}

/** The period split one way: each row's share of the metric as a bar, with its cost and tokens. */
function Breakdown(props: {
  title: string;
  rows: ReturnType<typeof usageBreakdown>;
  name(key: string | null): React.ReactNode;
}) {
  return (
    <section>
      <h3 className="usage-heading">{props.title}</h3>
      <ul className="usage-rows">
        {props.rows.map((row) => (
          <li key={row.key ?? ""} className="usage-row">
            <span className="usage-row-name">{props.name(row.key)}</span>
            <span className="meter" aria-hidden="true">
              <span className="meter-fill" style={{ width: `${row.share * 100}%` }} />
            </span>
            <span className="small muted">
              {t("usage.row", {
                share: Math.round(row.share * 100),
                cost: money(row.costUsd),
                tokens: compactCount(row.tokens),
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Overview(props: { summary: UsageSummary; metric: UsageMetric }) {
  const { summary, metric } = props;
  const instances = useShell((s) => s.instances);
  const totals = usageTotals(summary.buckets);
  const hourly = summary.bucketMs < 86_400_000;
  const caption =
    metric === "cost"
      ? hourly
        ? t("usage.hourlyCost")
        : t("usage.dailyCost")
      : hourly
        ? t("usage.hourlyTokens")
        : t("usage.dailyTokens");
  if (totals.runs === 0) return <p className="muted small">{t("usage.empty")}</p>;
  return (
    <>
      <div className="usage-tiles">
        <Tile label={t("usage.estimate")} value={money(totals.costUsd)} />
        <Tile label={t("usage.runs")} value={String(totals.runs)} />
        <Tile label={t("usage.processed")} value={compactCount(totals.tokens)} />
        <Tile
          label={t("usage.cached")}
          value={`${totals.inputTokens > 0 ? Math.round((totals.cachedTokens / totals.inputTokens) * 100) : 0}%`}
        />
      </div>
      <Chart
        series={usageSeries(summary, Date.now(), metric)}
        hourly={hourly}
        caption={caption}
        format={(value) => (metric === "cost" ? money(value) : compactCount(Math.round(value)))}
      />
      <Breakdown
        title={t("usage.byModel")}
        rows={usageBreakdown(summary.buckets, "model", metric)}
        name={(model) => model ?? t("usage.unknownModel")}
      />
      <Breakdown
        title={t("usage.byAccount")}
        rows={usageBreakdown(summary.buckets, "instanceId", metric)}
        name={(id) => {
          const instance = instances.find((i) => i.id === id);
          return instance ? (
            <span className="icon-label">
              <ProviderIcon kind={instance.kind} size={14} />
              {instance.label}
            </span>
          ) : (
            t("usage.removedAccount")
          );
        }}
      />
      <p className="small muted usage-note">
        {t("usage.note")}
        {totals.unpricedRuns > 0 && ` ${t("usage.unpriced", { count: totals.unpricedRuns })}`}
      </p>
    </>
  );
}

/**
 * Usage (decision 227): what the work done in CodeForge cost and how many tokens it took, over
 * the past day, week, month or quarter, by model and by account, and each account's limits.
 */
export function UsageDialog(props: { onClose(): void }) {
  const client = useClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>("cost");
  const [days, setDays] = useState<(typeof PERIODS)[number]>(7);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setError(null);
    client.call("usage.summary", { days, tzOffsetMinutes: new Date().getTimezoneOffset() }).then(
      (result) => {
        if (live) setSummary(result as UsageSummary);
      },
      (e: unknown) => {
        if (live) setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
      },
    );
    return () => {
      live = false;
    };
  }, [client, days]);
  return (
    <Dialog title={t("limits.label")} onClose={props.onClose} wide>
      <div className="usage-bar">
        <Choice<(typeof TABS)[number]>
          label={t("usage.metric")}
          value={tab}
          options={TABS}
          text={(option) => t(`usage.tab.${option}`)}
          onChange={setTab}
        />
        {tab !== "limits" && (
          <Choice<(typeof PERIODS)[number]>
            label={t("usage.period")}
            value={days}
            options={PERIODS}
            text={(option) => t(`usage.period.${option}`)}
            onChange={setDays}
          />
        )}
      </div>
      {tab === "limits" ? (
        <AccountsUsage full />
      ) : error ? (
        <p className="field-error small">{error}</p>
      ) : summary ? (
        <Overview summary={summary} metric={tab} />
      ) : (
        <p className="muted small">{t("git.working")}</p>
      )}
      <div className="form-actions">
        <button type="button" className="button button-primary" onClick={props.onClose}>
          {t("hooks.close")}
        </button>
      </div>
    </Dialog>
  );
}
