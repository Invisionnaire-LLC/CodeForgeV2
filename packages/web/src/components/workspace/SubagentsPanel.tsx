import type { InstanceView, ItemView } from "@codeforge/contracts";
import { Wrench, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { reducedMotion } from "../../board/motion.ts";
import { useCan, useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { compactCount, t } from "../../i18n/t.ts";
import { logoOf, ProviderIcon } from "../../icons/ProviderIcon.tsx";
import { drawPixeling, lookFor } from "../../pixelings/draw.ts";
import { SIZE } from "../../pixelings/scenes.ts";
import type { WorkspaceUi } from "./context.tsx";
import {
  isOver,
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

/** What the Pixeling does for each state: still once its agent has ended. */
const DOING = {
  running: "typing",
  left: "waiting",
  done: "still",
  failed: "still",
  stopped: "still",
  ended: "still",
} as const;

/** A frame about eight times a second: his typing, his dots and his scene step no faster. */
const FRAME_MS = 120;

/** The subagent as a Pixeling (decision 356), drawn only while it is in view. */
function Portrait(props: { agent: Subagent; codex: boolean }) {
  const { id, state, contextPct } = props.agent;
  const { codex } = props;
  const ref = useRef<HTMLCanvasElement>(null);
  const word = t(`subagents.state.${state}`);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const look = lookFor(id, codex);
    const doing = DOING[state];
    const image = context.createImageData(SIZE, SIZE);
    const draw = (now: number) => {
      const rgb = drawPixeling(look, { doing, word, contextPct }, now);
      for (let i = 0; i < SIZE * SIZE; i++) {
        image.data.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
        image.data[i * 4 + 3] = 255;
      }
      context.putImageData(image, 0, 0);
    };
    draw(Date.now());
    if (doing === "still" || reducedMotion()) return;
    let seen = true;
    const watcher = new IntersectionObserver((entries) => {
      seen = entries.at(-1)?.isIntersecting ?? true;
    });
    watcher.observe(canvas);
    const timer = setInterval(() => {
      if (seen && !document.hidden) draw(Date.now());
    }, FRAME_MS);
    return () => {
      clearInterval(timer);
      watcher.disconnect();
    };
  }, [id, codex, state, word, contextPct]);
  return (
    <canvas
      ref={ref}
      width={SIZE}
      height={SIZE}
      role="img"
      aria-label={word}
      className={cn(
        "box-content size-[72px] flex-none border [image-rendering:pixelated]",
        state === "failed" ? "border-destructive" : "border-foreground",
      )}
    />
  );
}

/** A figure with its sign in a ring before it. */
function Stat(props: { sign: ReactNode; title?: string; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap" title={props.title}>
      <span
        className="grid size-4 flex-none place-items-center rounded-full border border-current text-foreground"
        aria-hidden="true"
      >
        {props.sign}
      </span>
      {props.children}
    </span>
  );
}

/** A solid arrow, up or turned down. */
function Arrow(props: { down?: boolean }) {
  return (
    <svg
      viewBox="0 0 10 10"
      width={10}
      height={10}
      fill="currentColor"
      className={props.down ? "rotate-180" : undefined}
      aria-hidden="true"
    >
      <path d="M5 .5 8.2 5H5.8v4.5H4.2V5H1.8z" />
    </svg>
  );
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
          <h4 className={heading}>
            {[t("subagents.task"), agent.type].filter(Boolean).join(" · ")}
          </h4>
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
  instance: InstanceView | undefined;
  now: number;
  open: boolean;
  onToggle(): void;
  /** Takes it off the list; absent while it works, and for a viewer. */
  onRemove: (() => void) | undefined;
}) {
  const { agent, instance, now } = props;
  const details = useId();
  const running = agent.state === "running";
  const tokens = agent.tokens;
  const model = modelName(agent.model, instance?.catalog);
  const took = duration((agent.endedAt ?? now) - agent.startedAt);
  return (
    <li className="group/agent relative border-border not-first:border-t">
      <button
        type="button"
        className="flex w-full cursor-pointer items-stretch gap-3 border-0 bg-transparent px-3 py-2 text-left text-[12px] leading-[1.5] text-foreground hover:bg-accent"
        aria-expanded={props.open}
        aria-controls={props.open ? details : undefined}
        onClick={props.onToggle}
      >
        <Portrait agent={agent} codex={logoOf(instance?.kind ?? "") === "codex"} />
        <span className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 @[22rem]:flex-nowrap">
            <span className="truncate text-[14px]" title={agent.label}>
              {agent.label || t("item.subagent")}
            </span>
            <span
              className={cn(
                "flex-none whitespace-nowrap tabular-nums @[22rem]:ml-auto",
                running ? "text-primary" : "text-muted-foreground",
              )}
              title={agent.state === "left" ? t("subagents.left") : undefined}
            >
              {/* One left running has no end of its own: its turn's is not shown as its time. */}
              {agent.state === "left" ? t("subagents.background") : took}
            </span>
          </span>
          {agent.now && (
            <span className="flex min-w-0 items-baseline gap-1.5 text-primary">
              <Step step={agent.now} />
            </span>
          )}
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 text-muted-foreground tabular-nums">
            {tokens && (
              <>
                <Stat
                  sign={<Arrow />}
                  title={t("subagents.inputSplit", {
                    fresh: compactCount(Math.max(0, tokens.input - tokens.cached)),
                    cached: compactCount(tokens.cached),
                  })}
                >
                  {t("subagents.input", { count: compactCount(tokens.input) })}
                </Stat>
                <Stat sign={<Arrow down />}>
                  {t("subagents.output", { count: compactCount(tokens.output) })}
                </Stat>
              </>
            )}
            {agent.toolUses > 0 && (
              <Stat sign={<Wrench size={9} fill="currentColor" />}>
                {t("subagents.tools", { count: agent.toolUses })}
              </Stat>
            )}
            {model && (
              <span className="inline-flex min-w-0 items-center gap-1 @[22rem]:ml-auto">
                {instance && <ProviderIcon kind={instance.kind} logo={instance.logo} size={13} />}
                <span className="truncate">{model}</span>
              </span>
            )}
          </span>
        </span>
      </button>
      {props.onRemove && (
        <Button
          type="button"
          variant="filled"
          size="icon-sm"
          // On the picture's corner, where it covers no words.
          className="invisible absolute top-1 left-1 group-focus-within/agent:visible group-hover/agent:visible"
          aria-label={t("subagents.remove", { name: agent.label || t("item.subagent") })}
          title={t("subagents.remove", { name: agent.label || t("item.subagent") })}
          onClick={props.onRemove}
        >
          <X size={13} aria-hidden="true" />
        </Button>
      )}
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
 * The Sub-agents module (decisions 333, 356): every subagent of the thread as a row with its
 * Pixeling, what it is doing, how long it took, its tokens in and out, its tool calls and its
 * model. A row opens on its task, its latest steps and its result. Those that ended can be taken
 * off the list, one by one or all at once (decision 358).
 */
export function SubagentsPanel(props: { ui: WorkspaceUi; instance: InstanceView | undefined }) {
  const agents = useSubagents(props.ui);
  const clock = useNow(agents.some((agent) => agent.state === "running"));
  const [open, setOpen] = useState<string | null>(null);
  const client = useClient();
  const canClear = useCan("run");
  const { threadId } = props.ui;
  const clearable = canClear && agents.some(isOver);
  const clear = () => void client.command("thread.clearSubagents", { threadId });
  useAction("subagents.clear", clear, { enabled: clearable });
  if (agents.length === 0) {
    return (
      <p className="m-0 px-3 py-2.5 text-[12px] text-muted-foreground">{t("subagents.none")}</p>
    );
  }
  const total = subagentTotals(agents);
  return (
    <div className="@container">
      <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-[12px] text-muted-foreground tabular-nums">
        <span className="min-w-0 flex-1">
          {[
            t("subagents.count", { count: agents.length }),
            ...(total.input > 0 || total.output > 0
              ? [
                  t("subagents.input", { count: compactCount(total.input) }),
                  t("subagents.output", { count: compactCount(total.output) }),
                ]
              : []),
          ].join(" · ")}
        </span>
        {clearable && (
          <Button type="button" variant="link" onClick={clear}>
            {t("subagents.clear")}
          </Button>
        )}
      </div>
      <ul className="m-0 list-none p-0">
        {agents.map((agent) => (
          <Row
            key={agent.id}
            agent={agent}
            instance={props.instance}
            now={clock}
            open={open === agent.id}
            onToggle={() => setOpen(open === agent.id ? null : agent.id)}
            onRemove={
              canClear && isOver(agent)
                ? () => void client.command("thread.clearSubagents", { threadId, itemId: agent.id })
                : undefined
            }
          />
        ))}
      </ul>
    </div>
  );
}
