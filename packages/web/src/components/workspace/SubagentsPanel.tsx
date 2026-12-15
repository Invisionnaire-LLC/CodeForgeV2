import type { InstanceView, ItemView } from "@codeforge/contracts";
import { ArrowDown, ArrowUp, Check, CircleDashed, Minus, X } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import { cn } from "~/lib/utils.ts";
import { compactCount, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import {
  modelName,
  type Subagent,
  type SubagentStep,
  subagents,
  subagentTotals,
} from "./subagents.ts";

/** Steps listed when a row opens. */
const LATEST = 6;

/** The clock for running timers: every second while one runs, else still. */
function useNow(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  return now;
}

/** "48s", "1m 12s", "1h 3m" in the reader's language. */
function duration(ms: number): string {
  const unit = (value: number, name: "hour" | "minute" | "second") =>
    new Intl.NumberFormat(undefined, { style: "unit", unit: name, unitDisplay: "narrow" }).format(
      value,
    );
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return unit(seconds, "second");
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${unit(minutes, "minute")} ${unit(seconds % 60, "second")}`;
  return `${unit(Math.floor(minutes / 60), "hour")} ${unit(minutes % 60, "minute")}`;
}

function Mark(props: { state: Subagent["state"] }) {
  const size = { size: 13, className: "flex-none", "aria-hidden": true } as const;
  switch (props.state) {
    case "running":
      return (
        <span className="grid size-[13px] flex-none place-items-center" aria-hidden="true">
          <span className="mcp-busy size-[7px] rounded-full bg-primary" />
        </span>
      );
    case "done":
      return <Check {...size} className="flex-none text-success" />;
    case "failed":
      return <X {...size} className="flex-none text-destructive" />;
    case "left":
      return <CircleDashed {...size} className="flex-none text-muted-foreground" />;
    default:
      return <Minus {...size} className="flex-none text-muted-foreground" />;
  }
}

function Step(props: { step: SubagentStep }) {
  const { step } = props;
  return (
    <>
      <span className="flex-none">{t(`subagents.doing.${step.doing}`)}</span>
      {step.on && (
        <span className="truncate font-mono text-[11px]" title={step.on}>
          {step.on}
        </span>
      )}
    </>
  );
}

/** What it was asked, its latest steps and what it answered. */
function Details(props: { agent: Subagent; id: string }) {
  const { agent } = props;
  const hidden = agent.steps.length - LATEST;
  const block = "m-0 max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]";
  const heading = "m-0 mb-0.5 text-[11px] font-medium text-muted-foreground";
  const nothing = !agent.prompt && !agent.error && !agent.result && agent.steps.length === 0;
  return (
    <div
      id={props.id}
      className="flex flex-col gap-2.5 border-t border-border bg-background px-3 py-2.5 text-[12px]"
    >
      {nothing && <p className="m-0 text-muted-foreground">{t("subagents.noDetails")}</p>}
      {agent.prompt && (
        <div>
          <h4 className={heading}>{t("subagents.task")}</h4>
          <p className={block}>{agent.prompt}</p>
        </div>
      )}
      {agent.steps.length > 0 && (
        <div>
          <h4 className={heading}>{t("subagents.steps")}</h4>
          {hidden > 0 && (
            <p className="m-0 text-muted-foreground">
              {t("subagents.earlierSteps", { count: hidden })}
            </p>
          )}
          <ul className="m-0 list-none p-0">
            {agent.steps.slice(-LATEST).map((step) => (
              <li
                key={step.id}
                className={cn(
                  "flex min-w-0 items-baseline gap-1.5 py-px",
                  step.failed && "text-destructive",
                )}
              >
                <Step step={step} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {agent.error ? (
        <div>
          <h4 className={heading}>{t("subagents.error")}</h4>
          <p className={cn(block, "text-destructive")}>{agent.error}</p>
        </div>
      ) : (
        agent.result && (
          <div>
            <h4 className={heading}>{t("subagents.result")}</h4>
            <p className={block}>{agent.result}</p>
          </div>
        )
      )}
    </div>
  );
}

function Row(props: {
  agent: Subagent;
  model: string;
  now: number;
  open: boolean;
  onToggle(): void;
}) {
  const { agent, now } = props;
  const details = useId();
  const running = agent.state === "running";
  // One that was left running has no end of its own: its turn's is not shown as its time.
  const time = agent.state === "left" ? null : duration((agent.endedAt ?? now) - agent.startedAt);
  const tokens = agent.tokens;
  const about = [agent.type, props.model].filter(Boolean).join(" · ");
  return (
    <li className="border-border not-first:border-t">
      <button
        type="button"
        className={cn(
          "relative block w-full cursor-pointer border-0 bg-transparent px-3 py-2 text-left text-[12px] leading-[1.5] text-foreground hover:bg-accent",
          running && "mcp-live",
        )}
        aria-expanded={props.open}
        aria-controls={props.open ? details : undefined}
        onClick={props.onToggle}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Mark state={agent.state} />
          <span className={cn("truncate text-[13px]", running && "font-semibold")}>
            {agent.label || t("item.subagent")}
          </span>
          <span
            className={cn(
              "ml-auto flex-none whitespace-nowrap tabular-nums",
              running
                ? "text-primary"
                : agent.state === "failed"
                  ? "text-destructive"
                  : "text-muted-foreground",
            )}
          >
            {[
              agent.state === "failed"
                ? t("item.failed")
                : agent.state === "stopped"
                  ? t("run.interrupted")
                  : null,
              time,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
        {agent.now && (
          <span className="flex min-w-0 items-baseline gap-1.5 pl-[21px] text-primary">
            <Step step={agent.now} />
          </span>
        )}
        {agent.state === "left" && (
          <span className="block pl-[21px] text-muted-foreground">{t("subagents.left")}</span>
        )}
        {(tokens || agent.toolUses > 0 || about) && (
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 pl-[21px] text-muted-foreground tabular-nums">
            {tokens && (
              <>
                <span
                  className="inline-flex items-center gap-0.5 whitespace-nowrap"
                  title={t("subagents.inputSplit", {
                    fresh: compactCount(Math.max(0, tokens.input - tokens.cached)),
                    cached: compactCount(tokens.cached),
                  })}
                >
                  <ArrowDown size={11} aria-hidden="true" />
                  {t("subagents.input", { count: compactCount(tokens.input) })}
                </span>
                <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                  <ArrowUp size={11} aria-hidden="true" />
                  {t("subagents.output", { count: compactCount(tokens.output) })}
                </span>
              </>
            )}
            {agent.toolUses > 0 && (
              <span className="whitespace-nowrap">
                {t("subagents.tools", { count: agent.toolUses })}
              </span>
            )}
            {about && <span className="min-w-0 truncate @[22rem]:ml-auto">{about}</span>}
          </span>
        )}
      </button>
      {props.open && <Details agent={agent} id={details} />}
    </li>
  );
}

/** Subagents and what they did: the only items whose changes redraw the module. */
function useSubagents(ui: WorkspaceUi): Subagent[] {
  const items: ItemView[] = useStore(
    ui.store,
    useShallow((s) =>
      Object.values(s.items).filter((item) => item.kind === "subagent" || item.parentItemId),
    ),
  );
  return useMemo(() => subagents(items), [items]);
}

/** "2 running" in the tile's title bar while any works. */
export function SubagentsRunning(props: { ui: WorkspaceUi }) {
  const running = useStore(
    props.ui.store,
    (s) =>
      Object.values(s.items).filter((i) => i.kind === "subagent" && i.status === "running").length,
  );
  if (running === 0) return null;
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 px-1.5 text-[12px] text-primary">
      <span className="mcp-busy size-[7px] flex-none rounded-full bg-primary" />
      {t("subagents.running", { count: running })}
    </span>
  );
}

/**
 * The Sub-agents module (decision 333): every subagent of the thread as a row, with what it is
 * doing, how long it took, its tokens in and out, its tool calls and its model. A row opens on
 * its task, its latest steps and its result.
 */
export function SubagentsPanel(props: { ui: WorkspaceUi; instance: InstanceView | undefined }) {
  const agents = useSubagents(props.ui);
  const clock = useNow(agents.some((agent) => agent.state === "running"));
  const [open, setOpen] = useState<string | null>(null);
  if (agents.length === 0) {
    return (
      <p className="m-0 px-3 py-2.5 text-[12px] text-muted-foreground">{t("subagents.none")}</p>
    );
  }
  const total = subagentTotals(agents);
  return (
    <div className="@container">
      <p className="m-0 border-b border-border px-3 py-2 text-[12px] text-muted-foreground tabular-nums">
        {[
          t("subagents.count", { count: agents.length }),
          ...(total.input > 0 || total.output > 0
            ? [
                t("subagents.input", { count: compactCount(total.input) }),
                t("subagents.output", { count: compactCount(total.output) }),
              ]
            : []),
        ].join(" · ")}
      </p>
      <ul className="m-0 list-none p-0">
        {agents.map((agent) => (
          <Row
            key={agent.id}
            agent={agent}
            model={modelName(agent.model, props.instance?.catalog)}
            now={clock}
            open={open === agent.id}
            onToggle={() => setOpen(open === agent.id ? null : agent.id)}
          />
        ))}
      </ul>
    </div>
  );
}
