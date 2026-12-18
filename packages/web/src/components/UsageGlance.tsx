import type { InstanceView, ThreadView, UsageLimit } from "@codeforge/contracts";
import { Button } from "~/components/ui/button.tsx";
import { useRegistry } from "../commands/registry.ts";
import { compactCount, t } from "../i18n/t.ts";
import { currentLimits, formatReset, usePassed, windowName } from "./UsageLimits.tsx";
import { limitPace } from "./usageView.ts";

// Inline styles, as the stylesheet is at its budget (decision 252).
const LIST = { display: "flex", flexDirection: "column", gap: 12 } as const;
/** Name | bar | share on one line, the muted detail under it all; very narrow, the bar wraps. */
const LINE = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 12px" } as const;
const NAME = { flex: "0 0 96px", minWidth: 0 } as const;
const TRACK = {
  flex: "1 1 48px",
  position: "relative",
  height: 6,
  borderRadius: 3,
  background: "var(--hover)",
} as const;
/** As wide as its longest text, so the bars end together. */
const VALUE = { flex: "0 0 60px", textAlign: "right", fontVariantNumeric: "tabular-nums" } as const;

/** Amber at 20% remaining, red at 10% (10); else the accent. */
const ink = (used: number) =>
  used >= 90 ? "var(--danger)" : used >= 80 ? "var(--warning)" : "var(--accent)";

/**
 * One progress bar: the name, the bar and the share used, with a muted line under them. `tick`
 * marks how far through its time a usage window is, so running ahead of it shows at a glance.
 */
function Bar(props: {
  name: string;
  detail: string;
  used: number | null;
  value: string;
  title: string;
  tick?: number | null;
}) {
  const used = props.used ?? 0;
  return (
    <div title={props.title}>
      <div style={LINE}>
        <span className="text-[12px]" style={NAME}>
          {props.name}
        </span>
        <span data-cf="meter" style={TRACK} aria-hidden="true">
          <span
            data-cf="meter-fill"
            style={{
              position: "absolute",
              inset: "0 auto 0 0",
              width: `${used}%`,
              borderRadius: 3,
              background: ink(used),
              transition: "width 0.3s",
            }}
          />
          {props.tick != null && (
            <span
              style={{
                position: "absolute",
                inset: "-3px auto",
                left: `${props.tick}%`,
                width: 2,
                marginLeft: -1,
                borderRadius: 1,
                background: "var(--text-muted)",
              }}
            />
          )}
        </span>
        <span className="text-[12px] text-muted-foreground" style={VALUE}>
          {props.value}
        </span>
      </div>
      {props.detail && (
        <span
          className="text-[12px] text-muted-foreground"
          style={{ display: "block", marginTop: 2 }}
        >
          {props.detail}
        </span>
      )}
    </div>
  );
}

function LimitBar(props: { limit: UsageLimit }) {
  const { limit } = props;
  // A window whose reset passed is stale: never shown (05 rule 17).
  const reset = usePassed(limit.resetAt);
  if (limit.resetAt !== null && reset) return null;
  const now = Date.now();
  const used = Math.round(limit.exceeded ? 100 : (limit.usedPercent ?? 0));
  const pace = limitPace(limit, now);
  const name = windowName(limit);
  const when = limit.resetAt === null ? null : formatReset(limit.resetAt, now);
  return (
    <Bar
      name={name}
      detail={when === null ? "" : t("usage.resets", { when })}
      used={used}
      value={t("usage.used", { used })}
      title={
        when === null
          ? t("limits.tooltipNoReset", { window: name, used })
          : t("limits.tooltip", { window: name, used, time: when })
      }
      tick={pace ? Math.round(pace.elapsed * 100) : null}
    />
  );
}

/**
 * The Usage & context module (decisions 252–254): the thread's context, always, then each usage
 * window of its account, as progress bars, and a link to the Usage window.
 */
export function UsageGlance(props: { thread: ThreadView; instance: InstanceView | undefined }) {
  const open = useRegistry((s) => s.handlers["usage.open"]?.at(-1));
  const context = props.thread.context;
  const share = context?.limit
    ? Math.min(100, Math.round((context.used / context.limit) * 100))
    : null;
  const limits = currentLimits(props.instance?.limits ?? [], Date.now());
  return (
    <div data-pad className="px-3 py-2" style={LIST}>
      {context ? (
        <Bar
          name={t("context.label")}
          detail={
            context.limit
              ? t("glance.contextTokens", {
                  used: compactCount(context.used),
                  limit: compactCount(context.limit),
                })
              : ""
          }
          used={share}
          value={share === null ? compactCount(context.used) : t("usage.used", { used: share })}
          title={t("context.tooltip", {
            used: context.used.toLocaleString(),
            limit: context.limit ? context.limit.toLocaleString() : "?",
          })}
        />
      ) : (
        <Bar
          name={t("context.label")}
          detail={t("glance.contextNone")}
          used={null}
          value="–"
          title={t("glance.contextNone")}
        />
      )}
      {limits.map((limit) => (
        <LimitBar key={limit.id} limit={limit} />
      ))}
      {open && (
        <Button
          type="button"
          variant="link"
          size="sm"
          style={{ alignSelf: "flex-start", padding: 0 }}
          onClick={() => open.run()}
        >
          {t("glance.open")}
        </Button>
      )}
    </div>
  );
}
