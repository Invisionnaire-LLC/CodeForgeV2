import type { InstanceView } from "@codeforge/contracts";

type RowState = "connected" | "needs-auth" | "pending" | "failed" | "off";

export interface ConnectorRow {
  /** The CLI's own name, which the account's off-list keeps. */
  name: string;
  label: string;
  state: RowState;
  /** The connector's own switch; all off dims the rows but keeps each one's choice. */
  on: boolean;
}

const PREFIX = "claude.ai ";

/**
 * One row per connector the account's last session reported, plus every one the user turned off
 * that it did not report, so it can be turned back on (decision 272). The user's switch wins over
 * the reported state; one on here that the session had disabled is waiting to connect.
 */
export function connectorRows(
  instance: Pick<InstanceView, "connectors" | "connectorsOff">,
): ConnectorRow[] {
  const off = new Set(instance.connectorsOff.names);
  const reported = new Map(instance.connectors.map((c) => [c.name, c.status]));
  const names = new Set([...reported.keys(), ...off]);
  return [...names]
    .map((name): ConnectorRow => {
      const on = !off.has(name);
      const status = reported.get(name);
      const state: RowState =
        !on || instance.connectorsOff.all
          ? "off"
          : status === undefined || status === "disabled"
            ? "pending"
            : status;
      return { name, label: name.startsWith(PREFIX) ? name.slice(PREFIX.length) : name, state, on };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}
