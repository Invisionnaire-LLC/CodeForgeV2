import type { InstanceView, ItemView, McpIcons, McpUsage, ProjectId } from "@codeforge/contracts";
import { type CSSProperties, useEffect, useId, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import { Badge } from "~/components/ui/badge.tsx";
import { FieldError } from "~/components/ui/field.tsx";
import { Switch } from "~/components/ui/switch.tsx";
import { cn } from "~/lib/utils.ts";
import { useCan, useClient } from "../../client.tsx";
import { errorText, t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import {
  AFTERGLOW_MS,
  justUsed,
  type McpCall,
  type McpServer,
  type McpUse,
  mcpGroups,
  mcpProjectUse,
  mcpRowUse,
  mcpServers,
  mcpSummary,
} from "./mcp.ts";
import { useCall } from "./useCall.ts";

/** Calls listed when a row opens. */
const HISTORY = 5;
const STATES = ["connected", "needs-auth", "pending", "failed", "off"] as const;

/**
 * The clock the module reads: every 200 ms until `fastUntil`, so a running call's timer moves and
 * a row's afterglow ends on time, else twice a minute.
 */
function useNow(fastUntil: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      timer = setTimeout(tick, at < fastUntil ? 200 : 30_000);
    };
    tick();
    return () => clearTimeout(timer);
  }, [fastUntil]);
  return now;
}

/** "1.8s", "12s", "3m" in the reader's language. */
function duration(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  if (seconds < 60) {
    return new Intl.NumberFormat(undefined, {
      style: "unit",
      unit: "second",
      unitDisplay: "narrow",
      maximumFractionDigits: seconds < 10 ? 1 : 0,
    }).format(seconds);
  }
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit: "minute",
    unitDisplay: "narrow",
  }).format(Math.round(seconds / 60));
}

/** "12s ago", "2m ago", "3h ago". */
function ago(at: number, now: number): string {
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });
  // Never in the future: the server's clock may run ahead of this device's.
  const seconds = Math.min(0, Math.round((at - now) / 1000));
  if (seconds > -60) return format.format(seconds, "second");
  if (seconds > -3600) return format.format(Math.round(seconds / 60), "minute");
  return format.format(Math.round(seconds / 3600), "hour");
}

function took(call: McpCall, now: number): number {
  return (call.endedAt ?? now) - call.startedAt;
}

/**
 * A connected server's logo takes a tint of its own, from its name, so servers tell apart at a
 * glance; CodeForge's is the accent. One that is not connected stays plain.
 */
function logoStyle(server: McpServer): CSSProperties | undefined {
  if (server.source === "codeforge") {
    return {
      background: "color-mix(in srgb, var(--accent) 20%, var(--card))",
      color: "var(--accent)",
    };
  }
  if (server.state !== "connected") return undefined;
  let hue = 0;
  for (const char of server.label) hue = (hue * 31 + char.charCodeAt(0)) % 360;
  return {
    background: `color-mix(in srgb, hsl(${hue} 60% 50%) 20%, var(--card))`,
    color: `hsl(${hue} 70% 75%)`,
  };
}

function initials(server: McpServer, label: string): string {
  if (server.source === "codeforge") return "CF";
  return label.slice(0, 1).toUpperCase();
}

/** A server's state as a dot's colour; a busy one pings (`mcp-busy`, in the stylesheet). */
const DOT: Record<McpServer["state"] | "busy", string> = {
  connected: "bg-success",
  "needs-auth": "bg-warning",
  pending: "bg-idle",
  failed: "bg-destructive",
  off: "bg-transparent [box-shadow:inset_0_0_0_1.5px_var(--idle)]",
  busy: "mcp-busy bg-primary",
};

function Dot(props: { state: keyof typeof DOT; className?: string }) {
  return (
    <span className={cn("size-[7px] flex-none rounded-full", DOT[props.state], props.className)} />
  );
}

/** A chip beside a server's name: flat, on the hover colour, or tinted by its trouble. */
const NAME_CHIP =
  "rounded-[5px] border-0 bg-secondary px-1.5 py-px text-[10.5px] font-normal whitespace-nowrap";
const TINT = {
  warning: "bg-[color-mix(in_srgb,var(--warning)_14%,transparent)] text-warning",
  danger: "bg-[color-mix(in_srgb,var(--danger)_14%,transparent)] text-destructive",
};

/**
 * What a server is up to, under its name: the call running, its last call, what is wrong with
 * it, or where a local one comes from. A connected server with nothing to say has no line.
 */
function Status(props: { server: McpServer; now: number }) {
  const { server, now } = props;
  if (server.running) {
    return (
      <>
        <span>{t("mcp.calling")}</span>
        <span className="truncate font-mono">{server.running.tool}</span>
        <span className="truncate font-mono">{duration(took(server.running, now))}</span>
      </>
    );
  }
  if (server.state !== "connected" && server.state !== "off") {
    return <span>{t(`mcp.hint.${server.state}`)}</span>;
  }
  if (server.origin) {
    const { origin } = server;
    const from = origin.plugin
      ? t("localMcp.plugin", { plugin: origin.plugin })
      : origin.source === "plugin"
        ? null
        : t(`localMcp.source.${origin.source}`);
    return (
      // Wraps in a narrow tile: cut short, it lost whether the server runs here.
      <span className="min-w-0 [overflow-wrap:anywhere]">
        {[from, t(`localMcp.transport.${origin.transport}`)].filter(Boolean).join(" · ")}
      </span>
    );
  }
  return null;
}

/**
 * A server's last day as a line, one point an hour, filled below in the accent (decision 327; it
 * replaces decision 276's bar per tool, whose counts are its tooltip now). A quiet day is flat.
 */
function Sparkline(props: { use: McpUse }) {
  const fill = useId();
  const { hours } = props.use;
  const width = 88;
  const height = 26;
  const most = Math.max(1, ...hours);
  const points = hours.map((n, i): [number, number] => [
    (i / Math.max(1, hours.length - 1)) * width,
    height - 2 - ((height - 4) * n) / most,
  ]);
  // Through the midpoints, so the line bends smoothly between hours.
  const [first = [0, height], ...rest] = points;
  let line = `M${first[0]},${first[1]}`;
  let [x0, y0] = first;
  for (const [x1, y1] of rest) {
    line += ` Q${x0},${y0} ${(x0 + x1) / 2},${(y0 + y1) / 2}`;
    [x0, y0] = [x1, y1];
  }
  const end = points.at(-1) ?? first;
  line += ` L${end[0]},${end[1]}`;
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="hidden flex-none overflow-visible text-primary @[22rem]:block"
      role="img"
      aria-label={t("mcp.lastDay")}
    >
      <title>
        {[t("mcp.lastDay"), ...props.use.tools.map((tool) => `${tool.tool} ${tool.count}`)].join(
          "\n",
        )}
      </title>
      <defs>
        <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.35" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={`url(#${fill})`} />
      <path
        d={line}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function Calls(props: { calls: readonly McpCall[]; now: number }) {
  return (
    <ul className="m-0 list-none border-b border-[color-mix(in_srgb,var(--card-border)_60%,transparent)] pt-1 pr-3 pb-2 pl-16 text-[12px]">
      {props.calls
        .slice(-HISTORY)
        .reverse()
        .map((call) => (
          <li key={call.id} className="flex items-center gap-2 py-0.5">
            <span className="truncate font-mono">{call.tool}</span>
            {call.status === "failed" && <Badge variant="destructive">{t("item.failed")}</Badge>}
            {call.status === "stopped" && <Badge>{t("run.interrupted")}</Badge>}
            <span className="ml-auto whitespace-nowrap text-muted-foreground">
              {`${duration(took(call, props.now))} · ${ago(call.startedAt, props.now)}`}
            </span>
          </li>
        ))}
    </ul>
  );
}

function Row(props: {
  server: McpServer;
  /** The project's calls to it, or this thread's until those arrive. */
  use: McpUse | undefined;
  /** Its logo as a data URL, once the server has fetched it (decision 327). */
  icon: string | undefined;
  now: number;
  open: boolean;
  onToggle(): void;
  /** The server's switch, for a connector or a local server; `locked` while it cannot be set. */
  toggle: { locked: boolean; set(on: boolean): void } | null;
}) {
  const { server, use, now, toggle } = props;
  const label = server.source === "codeforge" ? t("mcp.codeforge") : server.label;
  const canOpen = server.calls.length > 0;
  const off = server.state === "off";
  const used = use !== undefined && use.count > 0 && !off;
  // Under the name: the call running, else its calls and when the last was, else its trouble or
  // where it comes from.
  const line = server.running ? (
    <Status server={server} now={now} />
  ) : used ? (
    <span className="truncate">
      {[
        use.failed > 0
          ? t("mcp.callsFailed", { count: use.count, failed: use.failed })
          : t("mcp.calls", { count: use.count }),
        use.last !== null ? ago(use.last, now) : null,
      ]
        .filter(Boolean)
        .join(" · ")}
    </span>
  ) : server.origin !== undefined || (server.state !== "connected" && !off) ? (
    <Status server={server} now={now} />
  ) : null;
  return (
    <li className="border-border not-first:border-t">
      <div
        className={cn(
          "relative flex items-center hover:bg-accent",
          // Lit while a call runs, then fading for a few seconds after it ends (the stylesheet).
          server.running ? "mcp-live" : justUsed(server, now) && "mcp-after",
        )}
      >
        <button
          type="button"
          className={cn(
            "flex min-w-0 flex-1 items-center gap-3 border-0 bg-transparent py-2.5 pr-2 pl-3 text-left text-foreground",
            canOpen ? "cursor-pointer" : "cursor-default",
            off && "opacity-55",
          )}
          aria-expanded={canOpen ? props.open : undefined}
          onClick={canOpen ? props.onToggle : undefined}
        >
          <span
            className="relative grid size-10 flex-none place-items-center rounded-[10px] border border-border bg-background text-[14px] font-bold"
            style={props.icon ? undefined : logoStyle(server)}
            aria-hidden="true"
          >
            {props.icon ? (
              <img src={props.icon} alt="" className="size-6 rounded-sm object-contain" />
            ) : (
              initials(server, label)
            )}
            {!off && (
              <Dot
                state={server.running ? "busy" : server.state}
                className="absolute -right-0.5 -bottom-0.5 outline-2 outline-card"
              />
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold">
              <span className="truncate">{label}</span>
              {server.state === "needs-auth" ? (
                <Badge className={cn(NAME_CHIP, TINT.warning)}>{t("mcp.chip.needs-auth")}</Badge>
              ) : server.state === "failed" ? (
                <Badge className={cn(NAME_CHIP, TINT.danger)}>{t("mcp.chip.failed")}</Badge>
              ) : server.source === "codeforge" ? (
                <Badge className={NAME_CHIP}>{t("mcp.source.codeforge")}</Badge>
              ) : null}
            </span>
            {line && (
              <span
                className={cn(
                  "mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground",
                  server.running && "text-primary",
                )}
              >
                {line}
              </span>
            )}
          </span>
          {used && <Sparkline use={use} />}
        </button>
        {toggle && (
          <Switch
            className="mr-3 ml-1"
            checked={!off}
            disabled={toggle.locked}
            aria-label={
              server.source === "local"
                ? t("localMcp.switch", { server: label })
                : t("connectors.switch", { connector: label })
            }
            onChange={(e) => toggle.set(e.target.checked)}
          />
        )}
      </div>
      {props.open && canOpen && <Calls calls={server.calls} now={now} />}
    </li>
  );
}

function useToolCalls(ui: WorkspaceUi): ItemView[] {
  return useStore(
    ui.store,
    useShallow((s) => Object.values(s.items).filter((item) => item.kind === "tool-call")),
  );
}

/** "1 in use" in the MCP tile's title bar while a call to a server runs (decision 275). */
export function McpInUse(props: { ui: WorkspaceUi; instance: InstanceView | undefined }) {
  const items = useToolCalls(props.ui);
  const busy = mcpSummary(mcpServers(props.instance, items)).busy;
  if (busy === 0) return null;
  return (
    <span className="ml-auto inline-flex items-center gap-1.5 px-1.5 text-[12px] text-primary">
      <Dot state="busy" />
      {t("mcp.inUse", { count: busy })}
    </span>
  );
}

/**
 * The MCP module (decision 275): the servers the thread's agent can reach, each with its state,
 * the project's calls to it by tool (decision 276) and the call running now, which lights its
 * row. A row with calls in this thread opens on the latest few. The servers are in sections by
 * where they come from, and a connector or a local server has its account switch on its row
 * (decision 310).
 */
export function McpPanel(props: {
  ui: WorkspaceUi;
  instance: InstanceView | undefined;
  /** The thread's project, whose own servers are listed with the account's (decision 311). */
  projectId: ProjectId | null;
}) {
  const items = useToolCalls(props.ui);
  const servers = useMemo(
    () => mcpServers(props.instance, items, props.projectId),
    [props.instance, items, props.projectId],
  );
  const summary = mcpSummary(servers);
  const lastEnded = Math.max(0, ...items.map((item) => item.endedAt ?? 0));
  const clock = useNow(summary.busy > 0 ? Number.POSITIVE_INFINITY : lastEnded + AFTERGLOW_MS);
  // A call newer than the last tick still reads as just now, never as later.
  const now = Math.max(clock, lastEnded, ...items.map((item) => item.startedAt));
  const [open, setOpen] = useState<string | null>(null);
  const client = useClient();
  const admin = useCan("admin");
  const [error, setError] = useState<string | null>(null);
  const instance = props.instance;
  const allOff = instance?.connectorsOff.all ?? false;
  const toggleOf = (server: McpServer) => {
    if (!instance || (server.source !== "claudeai" && server.source !== "local")) return null;
    const set = async (on: boolean) => {
      setError(null);
      const result =
        server.source === "local"
          ? await client.command("instance.setLocalMcp", {
              instanceId: instance.id,
              name: server.name,
              ...(server.origin?.projectId ? { projectId: server.origin.projectId } : {}),
              ...(server.origin?.approval ? { approval: server.origin.approval } : {}),
              on,
            })
          : await client.command("instance.setConnectors", {
              instanceId: instance.id,
              connector: { name: server.name, off: !on },
            });
      if (result.status === "rejected") setError(errorText(result.error.code));
    };
    return {
      locked: !admin || (server.source === "claudeai" && allOff),
      set: (on: boolean) => void set(on),
    };
  };
  // The project's calls are read again whenever a call here starts or ends.
  const settled = items.filter((item) => item.status !== "running").length;
  const usage = useCall<McpUsage>(
    "mcp.usage",
    { threadId: props.ui.threadId },
    `${props.ui.threadId}:${items.length}:${settled}`,
  );
  const project = useMemo(
    () => (usage.data ? mcpProjectUse(usage.data.calls) : null),
    [usage.data],
  );
  // Logos are asked for again only when the list of servers changes (decision 327).
  const names = servers
    .filter((server) => server.source !== "codeforge")
    .map((server) => server.name)
    .slice(0, 100);
  const icons = useCall<McpIcons>(
    "mcp.icons",
    { threadId: props.ui.threadId, names },
    `${props.ui.threadId}:${names.join("\n")}`,
  ).data?.icons;
  return (
    <div className="@container">
      <p className="m-0 flex flex-wrap gap-x-3.5 gap-y-1 border-b border-border px-3 py-2.5 text-[11.5px] text-muted-foreground">
        {STATES.filter((state) => summary[state] > 0).map((state) => (
          <span key={state} className="flex min-w-0 items-center gap-1.5">
            <Dot state={state} />
            <strong className="-mr-0.5 font-semibold text-foreground">{summary[state]}</strong>
            {t(`mcp.summary.${state}`)}
          </span>
        ))}
      </p>
      {error && <FieldError className="px-3">{error}</FieldError>}
      {mcpGroups(servers, (server) => mcpRowUse(server, project, now)).map((group) => (
        <section key={group.source} className="pb-1">
          {group.source !== "codeforge" && (
            <h3 className="m-0 flex items-baseline gap-2 px-3 pt-3 pb-1 text-[10.5px] font-semibold tracking-[0.06em] text-muted-foreground uppercase">
              {t(`mcp.group.${group.source}`)}
              <span className="font-normal tracking-normal normal-case">
                {group.source === "claudeai" && allOff
                  ? t("mcp.group.allOff")
                  : group.source === "agent"
                    ? group.servers.length
                    : t("mcp.group.count", {
                        on: group.servers.filter((server) => server.state !== "off").length,
                        total: group.servers.length,
                      })}
              </span>
            </h3>
          )}
          <ul className="m-0 list-none p-0">
            {group.servers.map((server) => (
              <Row
                key={server.key}
                server={server}
                use={mcpRowUse(server, project, now)}
                icon={icons?.[server.name]}
                now={now}
                open={open === server.key}
                onToggle={() => setOpen(open === server.key ? null : server.key)}
                toggle={toggleOf(server)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
