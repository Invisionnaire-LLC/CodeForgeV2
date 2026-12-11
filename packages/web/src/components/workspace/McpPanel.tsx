import type { InstanceView, ItemView, McpUsage } from "@codeforge/contracts";
import { type CSSProperties, useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useShallow } from "zustand/shallow";
import { t } from "../../i18n/t.ts";
import type { WorkspaceUi } from "./context.tsx";
import {
  AFTERGLOW_MS,
  justUsed,
  type McpCall,
  type McpServer,
  type McpUse,
  mcpProjectUse,
  mcpServers,
  mcpSummary,
  mcpThreadUse,
} from "./mcp.ts";
import { useCall } from "./useCall.ts";

/** Tools in a row's chart, and calls listed when a row opens. */
const TOOLS = 8;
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

function dotClass(server: McpServer): string {
  return server.running ? "mcp-dot mcp-busy" : `mcp-dot mcp-${server.state}`;
}

/** What a server is up to, under its name: the call running, its last call, or its state. */
function Status(props: { server: McpServer; now: number }) {
  const { server, now } = props;
  if (server.running) {
    return (
      <>
        <span>{t("mcp.calling")}</span>
        <span className="mcp-tool">{server.running.tool}</span>
        <span className="mcp-tool">{duration(took(server.running, now))}</span>
      </>
    );
  }
  const last = server.calls.at(-1);
  if (last) {
    return (
      <>
        <span className="mcp-tool">{last.tool}</span>
        <span>{`· ${ago(last.startedAt, now)}`}</span>
      </>
    );
  }
  if (server.state === "connected") return <span>{t("mcp.unused")}</span>;
  return <span>{t(`mcp.hint.${server.state}`)}</span>;
}

/**
 * The project's calls to a server as one bar per tool, rising to the most used, with its failures
 * as a red bar at the end; the tool running now is in the accent (decision 276).
 */
function ToolChart(props: { use: McpUse; running: string | null }) {
  const tools = props.use.tools.slice(0, TOOLS).reverse();
  const most = Math.max(1, ...tools.map((tool) => tool.count), props.use.failed);
  const height = (count: number) => 4 + Math.round((12 * count) / most);
  return (
    <span
      className="mcp-spark"
      title={props.use.tools.map((tool) => `${tool.tool} ${tool.count}`).join(" · ")}
    >
      {tools.map((tool) => (
        <i
          key={tool.tool}
          className={tool.tool === props.running ? "mcp-busy" : undefined}
          style={{ height: height(tool.count) }}
        />
      ))}
      {props.use.failed > 0 && (
        <i className="mcp-failed" style={{ height: height(props.use.failed) }} />
      )}
    </span>
  );
}

function Calls(props: { calls: readonly McpCall[]; now: number }) {
  return (
    <ul className="mcp-calls small">
      {props.calls
        .slice(-HISTORY)
        .reverse()
        .map((call) => (
          <li key={call.id}>
            <span className="mcp-tool">{call.tool}</span>
            {call.status === "failed" && (
              <span className="chip chip-danger">{t("item.failed")}</span>
            )}
            {call.status === "stopped" && <span className="chip">{t("run.interrupted")}</span>}
            <span className="muted mcp-when">
              {`${duration(took(call, props.now))} · ${ago(call.startedAt, props.now)}`}
            </span>
          </li>
        ))}
    </ul>
  );
}

function Row(props: {
  server: McpServer;
  use: McpUse | undefined;
  now: number;
  open: boolean;
  onToggle(): void;
}) {
  const { server, now } = props;
  const label = server.source === "codeforge" ? t("mcp.codeforge") : server.label;
  // The project's count once it has arrived, else what this thread shows.
  const use = props.use ?? (server.calls.length > 0 ? mcpThreadUse(server.calls) : undefined);
  const classes = ["mcp-row"];
  // Lit while a call runs, then fading for a few seconds after it ends.
  if (server.running) classes.push("mcp-live");
  else if (justUsed(server, now)) classes.push("mcp-after");
  if (server.state === "off") classes.push("mcp-dim");
  const canOpen = server.calls.length > 0;
  return (
    <li>
      <button
        type="button"
        className={classes.join(" ")}
        aria-expanded={canOpen ? props.open : undefined}
        onClick={canOpen ? props.onToggle : undefined}
      >
        <span className="mcp-logo" style={logoStyle(server)} aria-hidden="true">
          {initials(server, label)}
          <span className={dotClass(server)} />
        </span>
        <span className="mcp-main">
          <span className="mcp-name">
            {label}
            {server.state === "needs-auth" ? (
              <span className="chip account-warn">{t("mcp.chip.needs-auth")}</span>
            ) : server.state === "failed" ? (
              <span className="chip chip-danger">{t("mcp.chip.failed")}</span>
            ) : server.state === "off" ? null : (
              <span className="chip">{t(`mcp.source.${server.source}`)}</span>
            )}
          </span>
          <span className="mcp-sub">
            <Status server={server} now={now} />
          </span>
        </span>
        <span className="mcp-count">
          {server.state === "off" ? (
            t("mcp.off")
          ) : use && use.count > 0 ? (
            <>
              <ToolChart use={use} running={server.running?.tool ?? null} />
              {use.failed > 0
                ? t("mcp.callsFailed", { count: use.count, failed: use.failed })
                : t("mcp.calls", { count: use.count })}
            </>
          ) : (
            "—"
          )}
        </span>
      </button>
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
    <span className="mcp-head-live">
      <span className="mcp-dot mcp-busy" />
      {t("mcp.inUse", { count: busy })}
    </span>
  );
}

/**
 * The MCP module (decision 275): the servers the thread's agent can reach, each with its state,
 * the project's calls to it by tool (decision 276) and the call running now, which lights its
 * row. A row with calls in this thread opens on the latest few.
 */
export function McpPanel(props: { ui: WorkspaceUi; instance: InstanceView | undefined }) {
  const items = useToolCalls(props.ui);
  const servers = useMemo(() => mcpServers(props.instance, items), [props.instance, items]);
  const summary = mcpSummary(servers);
  const lastEnded = Math.max(0, ...items.map((item) => item.endedAt ?? 0));
  const clock = useNow(summary.busy > 0 ? Number.POSITIVE_INFINITY : lastEnded + AFTERGLOW_MS);
  // A call newer than the last tick still reads as just now, never as later.
  const now = Math.max(clock, lastEnded, ...items.map((item) => item.startedAt));
  const [open, setOpen] = useState<string | null>(null);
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
  return (
    <div className="mcp-panel">
      <p className="mcp-sum">
        {STATES.filter((state) => summary[state] > 0).map((state) => (
          <span key={state}>
            <span className={`mcp-dot mcp-${state}`} />
            <strong>{summary[state]}</strong>
            {t(`mcp.summary.${state}`)}
          </span>
        ))}
      </p>
      <ul className="mcp-list">
        {servers.map((server) => (
          <Row
            key={server.key}
            server={server}
            // Before the project's counts arrive the row shows this thread's.
            use={project ? project.get(server.key) : undefined}
            now={now}
            open={open === server.key}
            onToggle={() => setOpen(open === server.key ? null : server.key)}
          />
        ))}
      </ul>
    </div>
  );
}
