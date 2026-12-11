import type {
  ConnectorStatus,
  InstanceId,
  InstanceView,
  LocalMcpServer,
} from "@codeforge/contracts";
import type { LocalMcpConfig } from "@codeforge/core";
import type { LocalMcpEntry } from "./localServers.ts";

/**
 * This machine's MCP servers as Claude accounts see them (decision 280). The full configurations
 * stay here; accounts get each server's name, source, transport and the state their sessions last
 * read, and sessions get the full configuration of the servers turned on for their account.
 */
export function createLocalMcpState(deps: {
  instances(): readonly Pick<InstanceView, "id" | "kind" | "localMcpOn">[];
  instance(id: InstanceId): Pick<InstanceView, "id" | "kind" | "localMcpOn"> | undefined;
  /** Reads both settings files again. */
  load(): LocalMcpEntry[];
  submit(payload: { instanceId: InstanceId; servers: LocalMcpServer[] }): void;
}): {
  /** Reads the files again and updates every Claude account's list. */
  refresh(): void;
  /** Reads the files again; the account's turned-on servers that are still listed, to run. */
  onFor(id: InstanceId): Record<string, LocalMcpConfig>;
  /** The state a session of the account read for its local servers. */
  report(id: InstanceId, list: { name: string; status: ConnectorStatus }[]): void;
} {
  let entries: LocalMcpEntry[] = [];
  const states = new Map<InstanceId, Map<string, ConnectorStatus>>();

  const publish = (id: InstanceId) => {
    const status = states.get(id);
    deps.submit({
      instanceId: id,
      servers: entries.map(({ name, source, transport }) => {
        const state = status?.get(name);
        return { name, source, transport, ...(state ? { status: state } : {}) };
      }),
    });
  };
  const refresh = () => {
    entries = deps.load();
    for (const instance of deps.instances()) {
      if (instance.kind === "claude") publish(instance.id);
    }
  };

  return {
    refresh,
    onFor(id) {
      refresh();
      const instance = deps.instance(id);
      if (instance?.kind !== "claude") return {};
      const on = new Set(instance.localMcpOn);
      return Object.fromEntries(
        entries.filter((e) => on.has(e.name)).map((e) => [e.name, e.config]),
      );
    },
    report(id, list) {
      const instance = deps.instance(id);
      if (instance?.kind !== "claude") return;
      states.set(id, new Map(list.map((s) => [s.name, s.status])));
      publish(id);
    },
  };
}
