import { ServiceCallError } from "@codeforge/client-runtime";
import type { UsageSummary } from "@codeforge/contracts";
import { RefreshCw } from "lucide-react";
import { type MouseEvent, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { NativeSelect } from "~/components/ui/input.tsx";
import { tabTriggerVariants } from "~/components/ui/tabs.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient, useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { kindLabel } from "./settings/kinds.ts";
import { UsageAccounts } from "./UsageAccounts.tsx";
import {
  axisTicks,
  chartAreas,
  shortCount,
  type UsageMetric,
  usageAccounts,
  usageColors,
  usageForAccount,
  usageModels,
  usageProviders,
  usageSeries,
  usageTimes,
  usageTotals,
  usageTypes,
} from "./usageView.ts";
import { Window } from "./Window.tsx";

// And Edit layout's bar, the menu of modules to add and the list of your own (decision 354).
export { AddMenu } from "../board/AddMenu.tsx";
export { ArrangeBar } from "../board/ArrangeBar.tsx";
// And the MCP module (decision 275).
export { ArtifactView } from "../board/ArtifactView.tsx";
export { YourModules } from "../board/YourModules.tsx";
// The module's glance rides in this chunk, so the two are one file of the desktop package,
// whose file budget counts the web client's files (decision 258).
export { UsageGlance } from "./UsageGlance.tsx";
export { McpInUse, McpPanel } from "./workspace/McpPanel.tsx";
// And the Sub-agents module (decision 333).
export { SubagentsPanel, SubagentsRunning } from "./workspace/SubagentsPanel.tsx";
// Loaded by the board from this chunk too, so the To-do module adds no file (decision 262).
export { TodoPanel } from "./workspace/TodoPanel.tsx";

const TABS = ["cost", "tokens", "limits"] as const;
const PERIODS = [1, 7, 30, 90] as const;
const SPLITS = ["model", "account", "time"] as const;
const DAY = 86_400_000;
/** The chart's drawing box; the picture stretches to the room it has. */
const WIDTH = 600;
const HEIGHT = 224;
/** How strongly each kind of token is inked in the split bar, in the order they are listed. */
const INK = { input: 0.28, cacheRead: 0.45, cacheWrite: 0.7, output: 1, other: 0.16 };

const money = (usd: number) =>
  usd.toLocaleString(undefined, { style: "currency", currency: "USD" });
const percent = (share: number) =>
  share > 0 && share < 0.001 ? "<0.1%" : `${(share * 100).toFixed(1)}%`;
const providerName = (provider: string) =>
  provider ? kindLabel(provider) : t("usage.removedAccount");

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
    <div
      className="flex gap-0.5 overflow-x-auto [scrollbar-width:none]"
      role="group"
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <button
          key={option}
          type="button"
          className={tabTriggerVariants({ active: option === props.value })}
          aria-pressed={option === props.value}
          onClick={() => props.onChange(option)}
        >
          {props.text(option)}
        </button>
      ))}
    </div>
  );
}

function ProviderLabel(props: { provider: string; children?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {props.provider && <ProviderIcon kind={props.provider} size={14} />}
      {props.children ?? providerName(props.provider)}
    </span>
  );
}

/**
 * The providers' cost or tokens per hour or day, each as its own line from the floor, the
 * largest behind. The pointer picks the nearest hour or day and a note lists each provider's
 * figure for it; the table below holds the same figures for readers who cannot use the picture.
 */
function Chart(props: {
  series: { at: number; values: number[] }[];
  providers: readonly string[];
  colors: Record<string, string>;
  caption: string;
  when(at: number): string;
  format(value: number): string;
  tick(value: number): string;
}) {
  const { series } = props;
  const [hover, setHover] = useState<number | null>(null);
  const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);
  const ticks = axisTicks(Math.max(0, ...series.flatMap((row) => row.values)));
  const top = ticks.at(-1) ?? 0;
  const areas = chartAreas(
    series.map((row) => row.values),
    top,
    WIDTH,
    HEIGHT,
  );
  const point = hover === null ? undefined : series[hover];
  const pick = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.round(((event.clientX - box.left) / box.width) * (series.length - 1));
    setHover(Math.max(0, Math.min(series.length - 1, index)));
  };
  const marks = [series[0], series[Math.floor((series.length - 1) / 2)], series.at(-1)];
  return (
    <figure className="[grid-column:span_2] min-w-0 m-0">
      <figcaption className="text-[14px] font-medium m-0">{props.caption}</figcaption>
      <div className="flex gap-2 h-56 mt-3 mr-0 mb-1.5 ml-0">
        <div
          className="text-[12px] text-muted-foreground w-12 flex flex-col-reverse justify-between text-right leading-[0]"
          aria-hidden="true"
        >
          {ticks.map((tick) => (
            <span key={tick}>{props.tick(tick)}</span>
          ))}
        </div>
        <div
          className="relative flex-1"
          role="img"
          aria-label={props.caption}
          onMouseMove={pick}
          onMouseLeave={() => setHover(null)}
        >
          <svg
            className="size-full overflow-visible"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {ticks.map((tick) => {
              const y = HEIGHT - (top > 0 ? tick / top : 0) * HEIGHT;
              return (
                <line
                  key={tick}
                  className="fill-none stroke-border stroke-1 [vector-effect:non-scaling-stroke]"
                  x1={0}
                  x2={WIDTH}
                  y1={y}
                  y2={y}
                />
              );
            })}
            {areas.map((area, index) => {
              const provider = props.providers[index] ?? "";
              return (
                <g key={provider} style={{ color: props.colors[provider] }}>
                  <path
                    className="fill-current stroke-none [fill-opacity:0.12] [vector-effect:non-scaling-stroke]"
                    d={area.area}
                  />
                  <path
                    className="fill-none stroke-current stroke-2 [vector-effect:non-scaling-stroke]"
                    d={area.line}
                  />
                </g>
              );
            })}
          </svg>
          {point && hover !== null && (
            <>
              <span
                className="absolute inset-[0_auto_0_0] border-l border-[var(--text-muted)] pointer-events-none"
                style={{ left: `${(hover / (series.length - 1)) * 100}%` }}
              />
              <div
                className={cn(
                  "absolute top-0 left-2 grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 rounded-sm border border-border bg-popover px-2 py-1.5 text-[12px] whitespace-nowrap [&>:first-child]:col-span-full",
                  hover < series.length / 2 && "right-2 left-auto",
                )}
              >
                <span className="text-muted-foreground">{props.when(point.at)}</span>
                {props.providers.map((provider, index) => (
                  <ProviderValue
                    key={provider}
                    color={props.colors[provider]}
                    name={providerName(provider)}
                    value={props.format(point.values[index] ?? 0)}
                  />
                ))}
                {props.providers.length > 1 && (
                  <ProviderValue
                    name={t("usage.col.total")}
                    value={props.format(sum(point.values))}
                  />
                )}
              </div>
            </>
          )}
        </div>
      </div>
      <div
        className="text-muted-foreground flex justify-between ml-14 uppercase text-[11px]"
        aria-hidden="true"
      >
        {marks.map((mark, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the first, middle and last mark never reorder
          <span key={index}>{mark ? props.when(mark.at) : ""}</span>
        ))}
      </div>
    </figure>
  );
}

/** One line of the chart's note: a provider's dot and name, then its figure. */
function ProviderValue(props: { color?: string | undefined; name: string; value: string }) {
  return (
    <>
      <span className="whitespace-nowrap flex items-center gap-1.5">
        {props.color && (
          <span
            className="flex-none w-2 h-2 rounded-[50%] bg-current"
            style={{ color: props.color }}
          />
        )}
        {props.name}
      </span>
      <span className="text-right tabular-nums">{props.value}</span>
    </>
  );
}

function Overview(props: { summary: UsageSummary; metric: UsageMetric; oneAccount: boolean }) {
  const { summary, metric } = props;
  const [picked, setSplit] = useState<(typeof SPLITS)[number]>("model");
  // One account's figures have no account to break down by.
  const splits: readonly (typeof SPLITS)[number][] = props.oneAccount
    ? SPLITS.filter((option) => option !== "account")
    : SPLITS;
  const split = splits.includes(picked) ? picked : "model";
  if (summary.buckets.length === 0)
    return <p className="text-muted-foreground text-[12px]">{t("usage.empty")}</p>;
  const cost = metric === "cost";
  const hourly = summary.bucketMs < DAY;
  const totals = usageTotals(summary.buckets);
  const providers = usageProviders(summary, metric);
  const names = providers.map((p) => p.provider);
  const colors = usageColors(names);
  const sessions = providers.reduce((count, p) => count + p.sessions, 0);
  const figure = (usd: number, tokens: number) => (cost ? money(usd) : shortCount(tokens));
  const when = (at: number) =>
    hourly
      ? new Date(at).toLocaleString(undefined, { weekday: "short", hour: "numeric" })
      : new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const types = usageTypes(totals, metric);
  const models = usageModels(summary.buckets, metric);
  const peak = Math.max(...models.map((m) => m.share), 0);
  const timeLabel = hourly ? t("usage.by.hour") : t("usage.by.day");
  return (
    <>
      <div className="grid [grid-template-columns:repeat(auto-fit,minmax(min(100%,288px),1fr))] gap-6">
        <div className="flex flex-col gap-1">
          <strong className="text-[36px] font-semibold leading-[1.1]">
            {figure(totals.costUsd, totals.tokens)}
          </strong>
          <span className="text-[12px] text-muted-foreground">
            {t(cost ? "usage.sessionsEstimate" : "usage.sessions", { count: sessions })}
          </span>
          <ul className="mx-0 mt-4 mb-0 grid list-none gap-5 p-0">
            {providers.map((p) => (
              <li key={p.provider}>
                <span className="whitespace-nowrap flex items-center gap-1.5">
                  <span
                    className="flex-none w-2 h-2 rounded-[50%] bg-current"
                    style={{ color: colors[p.provider] }}
                  />
                  <ProviderLabel provider={p.provider} />
                  <span className="text-[12px] text-muted-foreground">
                    {t("usage.sessions", { count: p.sessions })}
                  </span>
                  <span className="ml-auto text-right font-medium tabular-nums">
                    {figure(p.costUsd, p.tokens)}
                  </span>
                </span>
                <span className="text-[12px] text-muted-foreground">
                  {cost
                    ? t("usage.shareOfCost", {
                        share: percent(p.share),
                        tokens: shortCount(p.tokens),
                      })
                    : t("usage.shareOfTokens", { share: percent(p.share), cost: money(p.costUsd) })}
                </span>
              </li>
            ))}
          </ul>
        </div>
        <Chart
          series={usageSeries(summary, Date.now(), metric, names)}
          providers={names}
          colors={colors}
          caption={t(
            cost
              ? hourly
                ? "usage.hourlyCost"
                : "usage.dailyCost"
              : hourly
                ? "usage.hourlyTokens"
                : "usage.dailyTokens",
          )}
          when={when}
          format={(value) => (cost ? money(value) : shortCount(value))}
          tick={(value) =>
            cost
              ? value.toLocaleString(undefined, {
                  style: "currency",
                  currency: "USD",
                  maximumFractionDigits: value > 0 && value < 10 ? 2 : 0,
                })
              : shortCount(value)
          }
        />
      </div>
      <section>
        <h3 className="text-[14px] font-medium m-0">{t("usage.totals")}</h3>
        <dl className="mx-0 mt-3 mb-0 grid grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-x-6 gap-y-4 [&_dd]:m-0 [&_dd]:text-[16px] [&_dd]:font-medium">
          {(
            [
              ["usage.processed", shortCount(totals.tokens)],
              ["usage.cached", shortCount(totals.cacheReadTokens)],
              ["usage.uncached", shortCount(totals.inputTokens)],
              ["usage.output", shortCount(totals.outputTokens)],
              ["usage.savings", money(totals.savingsUsd)],
            ] as const
          ).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[12px] text-muted-foreground">{t(label)}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      {types.length > 0 && (
        <section className="w-[min(100%,464px)]">
          <h3 className="text-[14px] font-medium m-0">
            {t(cost ? "usage.costByType" : "usage.tokensByType")}
          </h3>
          <div
            className="mx-0 my-2.5 flex h-2 gap-0.5 text-foreground *:min-w-1 *:rounded-[4px] *:bg-current"
            aria-hidden="true"
          >
            {types.map((part) => (
              <span key={part.type} style={{ flexGrow: part.value, opacity: INK[part.type] }} />
            ))}
          </div>
          <ul className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 text-[12px] [&>li]:flex [&>li]:items-center [&>li]:gap-1.5">
            {types.map((part) => (
              <li key={part.type}>
                <span
                  className="min-w-1 rounded-[2px] bg-current w-2 h-2"
                  style={{ opacity: INK[part.type] }}
                />
                <span className="text-muted-foreground">{t(`usage.type.${part.type}`)}</span>
                <span className="text-right tabular-nums">
                  {cost ? money(part.value) : shortCount(part.value)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section>
        <div className="flex justify-between items-center gap-2 mb-2">
          <h3 className="text-[14px] font-medium m-0">{t("usage.breakdown")}</h3>
          <Choice<(typeof SPLITS)[number]>
            label={t("usage.by")}
            value={split}
            options={splits}
            text={(option) =>
              option === "model"
                ? t("usage.by.model")
                : option === "account"
                  ? t("usage.by.account")
                  : timeLabel
            }
            onChange={setSplit}
          />
        </div>
        {split === "model" ? (
          <table className={USAGE_TABLE}>
            <thead>
              <tr className="text-[12px] text-muted-foreground">
                <th>{t("usage.col.rank")}</th>
                <th className="is-text">{t("usage.by.model")}</th>
                <th>{t("usage.col.cost")}</th>
                <th>{t("usage.col.share")}</th>
                <th>{t("usage.col.tokens")}</th>
              </tr>
            </thead>
            <tbody>
              {models.map((model, index) => (
                <tr key={`${model.provider}|${model.model ?? ""}`}>
                  <td className="text-[12px] text-muted-foreground">{index + 1}</td>
                  <td className="is-text">
                    <ProviderLabel provider={model.provider}>
                      {model.model ?? t("usage.unknownModel")}
                    </ProviderLabel>
                    <span
                      className="block max-w-48 h-0.5 mt-1.5 rounded-[2px] bg-current"
                      style={{
                        width: `max(8px, ${peak > 0 ? (model.share / peak) * 100 : 0}%)`,
                        color: colors[model.provider],
                      }}
                    />
                  </td>
                  <td>{model.priced ? money(model.costUsd) : t("usage.noPrice")}</td>
                  <td>{percent(model.share)}</td>
                  <td>{shortCount(model.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : split === "account" ? (
          <AccountTable summary={summary} metric={metric} colors={colors} />
        ) : (
          <table className={USAGE_TABLE}>
            <thead>
              <tr className="text-[12px] text-muted-foreground">
                <th className="is-text">{timeLabel}</th>
                {names.map((provider) => (
                  <th key={provider}>{providerName(provider)}</th>
                ))}
                <th>{t("usage.col.total")}</th>
                <th>{t("usage.col.tokens")}</th>
              </tr>
            </thead>
            <tbody>
              {usageTimes(summary, names).map((row) => (
                <tr key={row.at}>
                  <td className="is-text">{when(row.at)}</td>
                  {names.map((provider, index) => (
                    <td key={provider}>{money(row.costs[index] ?? 0)}</td>
                  ))}
                  <td>{money(row.costUsd)}</td>
                  <td>{shortCount(row.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <p className="text-[12px] text-muted-foreground m-0">
        {t("usage.note")}
        {totals.unpricedTokens > 0 &&
          ` ${t("usage.unpriced", { tokens: shortCount(totals.unpricedTokens) })}`}
      </p>
    </>
  );
}

/** The period by account (decision 267): what each account's agent used, under its name. */
/** The breakdown's tables: figures to the right, the name column taking the rest. */
const USAGE_TABLE =
  "w-full border-collapse text-[14px] tabular-nums [&_:is(th,td)]:px-3 [&_:is(th,td)]:py-2 [&_:is(th,td)]:text-right [&_:is(th,td)]:font-normal [&_:is(th,td)]:whitespace-nowrap [&_.is-text]:w-full [&_.is-text]:text-left [&_td]:border-t [&_td]:border-border [&_tbody_tr:hover]:bg-accent";

function AccountTable(props: {
  summary: UsageSummary;
  metric: UsageMetric;
  colors: Record<string, string>;
}) {
  const instances = useShell((s) => s.instances);
  const rows = usageAccounts(props.summary, props.metric);
  const peak = Math.max(...rows.map((r) => r.share), 0);
  return (
    <table className={USAGE_TABLE}>
      <thead>
        <tr className="text-[12px] text-muted-foreground">
          <th className="is-text">{t("usage.by.account")}</th>
          <th>{t("usage.col.cost")}</th>
          <th>{t("usage.col.share")}</th>
          <th>{t("usage.col.sessions")}</th>
          <th>{t("usage.col.tokens")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.account || "unknown"}>
            <td className="is-text">
              <ProviderLabel provider={row.provider}>
                {instances.find((i) => i.id === row.account)?.label ?? t("usage.unknownAccount")}
              </ProviderLabel>
              <span
                className="block max-w-48 h-0.5 mt-1.5 rounded-[2px] bg-current"
                style={{
                  width: `max(8px, ${peak > 0 ? (row.share / peak) * 100 : 0}%)`,
                  color: props.colors[row.provider],
                }}
              />
            </td>
            <td>{money(row.costUsd)}</td>
            <td>{percent(row.share)}</td>
            <td>{row.sessions}</td>
            <td>{shortCount(row.tokens)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Which account the window shows (decision 268): every account, or one of those with requests in
 * the period, by name. Shown only when there is more than one to choose from.
 */
function AccountPicker(props: {
  summary: UsageSummary;
  value: string | null;
  onChange(account: string | null): void;
}) {
  const instances = useShell((s) => s.instances);
  const name = (account: string) =>
    instances.find((i) => i.id === account)?.label ?? t("usage.unknownAccount");
  const ids = new Set(props.summary.accounts.map((a) => a.account));
  // A picked account keeps its place in a period where it did nothing.
  if (props.value !== null) ids.add(props.value);
  if (ids.size < 2 && props.value === null) return null;
  const accounts = [...ids].sort((a, b) => name(a).localeCompare(name(b)));
  return (
    <NativeSelect
      size="sm"
      className="w-auto max-w-[220px]"
      aria-label={t("usage.account")}
      value={props.value ?? ALL}
      onChange={(event) => props.onChange(event.target.value === ALL ? null : event.target.value)}
    >
      <option value={ALL}>{t("usage.allAccounts")}</option>
      {accounts.map((account) => (
        <option key={account} value={account}>
          {name(account)}
        </option>
      ))}
    </NativeSelect>
  );
}

/** The picker's value for every account; no account id has this form. */
const ALL = "*";

/**
 * Usage (decisions 227, 229, 232): a window over the app with what the accounts' agents cost and
 * how many tokens they took over the past day, week, month or quarter, by provider, by kind of
 * token, by model and by day, and each account's limits. Its header picks the period and the
 * figure.
 */
export function UsageDialog(props: { onClose(): void }) {
  const client = useClient();
  const [tab, setTab] = useState<(typeof TABS)[number]>("cost");
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [summary, setSummary] = useState<UsageSummary | null>(null);
  const [account, setAccount] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Asking again reads what the agents wrote since: the refresh button, and the palette's entry.
  const [round, setRound] = useState(0);
  const refresh = () => setRound((n) => n + 1);
  useAction("usage.refresh", refresh, { enabled: tab !== "limits" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` only asks again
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
  }, [client, days, round]);
  const day = (at: number) =>
    new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return (
    <Window
      title={t("limits.label")}
      note={
        tab !== "limits" && summary
          ? t("usage.range", { start: day(summary.since), end: day(Date.now()) })
          : undefined
      }
      onClose={props.onClose}
      tools={
        <>
          {tab !== "limits" && summary && (
            <AccountPicker summary={summary} value={account} onChange={setAccount} />
          )}
          {tab !== "limits" && (
            <Choice<(typeof PERIODS)[number]>
              label={t("usage.period")}
              value={days}
              options={PERIODS}
              text={(option) => t(`usage.period.${option}`)}
              onChange={setDays}
            />
          )}
          <Choice<(typeof TABS)[number]>
            label={t("usage.metric")}
            value={tab}
            options={TABS}
            text={(option) => t(`usage.tab.${option}`)}
            onChange={setTab}
          />
          {tab !== "limits" && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              title={t("action.refreshUsage")}
              aria-label={t("action.refreshUsage")}
              onClick={refresh}
            >
              <RefreshCw size={15} aria-hidden="true" />
            </Button>
          )}
        </>
      }
    >
      {tab === "limits" ? (
        <UsageAccounts />
      ) : error ? (
        <FieldError>{error}</FieldError>
      ) : summary ? (
        <Overview
          summary={usageForAccount(summary, account)}
          metric={tab}
          oneAccount={account !== null}
        />
      ) : (
        <p className="text-muted-foreground text-[12px]">{t("git.working")}</p>
      )}
    </Window>
  );
}
