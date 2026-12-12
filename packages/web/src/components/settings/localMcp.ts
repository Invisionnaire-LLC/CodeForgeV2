import { type InstanceView, type LocalMcpServer, localMcpKey } from "@codeforge/contracts";

type RowState = "connected" | "needs-auth" | "pending" | "failed" | "off";

export interface LocalMcpRow {
  /** The server's name as its switch and its tools know it. */
  name: string;
  /** What to call it: a plugin's server without the `plugin:<plugin>:` in front. */
  label: string;
  /** The Claude Code plugin it comes with (decision 311). */
  plugin?: string;
  /** The one project whose threads can use it (decision 311). */
  projectId?: LocalMcpServer["projectId"];
  /** A project file's entry as a fingerprint, sent with its switch (decision 312). */
  approval?: string;
  source: LocalMcpServer["source"];
  transport: LocalMcpServer["transport"];
  on: boolean;
  state: RowState;
}

/**
 * One row per MCP server set up on this machine for Claude (decisions 280 and 311): those every
 * thread can use first, then each project's own, by name. Off until turned on; an on one with no
 * state yet, or one a session had disabled, is waiting to connect.
 */
export function localMcpRows(
  instance: Pick<InstanceView, "localMcp" | "localMcpOn">,
): LocalMcpRow[] {
  const on = new Set(instance.localMcpOn);
  return instance.localMcp
    .map((server): LocalMcpRow => {
      const isOn = on.has(localMcpKey(server));
      const state: RowState = !isOn
        ? "off"
        : server.status === undefined || server.status === "disabled"
          ? "pending"
          : server.status;
      const plugin = server.source === "plugin" ? /^plugin:(.+?):(.+)$/.exec(server.name) : null;
      return {
        name: server.name,
        label: plugin?.[2] ?? server.name,
        ...(plugin?.[1] ? { plugin: plugin[1] } : {}),
        ...(server.projectId ? { projectId: server.projectId } : {}),
        ...(server.approval ? { approval: server.approval } : {}),
        source: server.source,
        transport: server.transport,
        on: isOn,
        state,
      };
    })
    .sort(
      (a, b) =>
        (a.projectId ?? "").localeCompare(b.projectId ?? "") || a.label.localeCompare(b.label),
    );
}
