import type { InstanceView, LocalMcpServer } from "@codeforge/contracts";

type RowState = "connected" | "needs-auth" | "pending" | "failed" | "off";

export interface LocalMcpRow {
  name: string;
  source: LocalMcpServer["source"];
  transport: LocalMcpServer["transport"];
  on: boolean;
  state: RowState;
}

/**
 * One row per MCP server set up on this machine for Claude (decision 280), by name. Off until
 * turned on; an on one with no state yet, or one a session had disabled, is waiting to connect.
 */
export function localMcpRows(
  instance: Pick<InstanceView, "localMcp" | "localMcpOn">,
): LocalMcpRow[] {
  const on = new Set(instance.localMcpOn);
  return instance.localMcp
    .map((server): LocalMcpRow => {
      const isOn = on.has(server.name);
      const state: RowState = !isOn
        ? "off"
        : server.status === undefined || server.status === "disabled"
          ? "pending"
          : server.status;
      return {
        name: server.name,
        source: server.source,
        transport: server.transport,
        on: isOn,
        state,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
