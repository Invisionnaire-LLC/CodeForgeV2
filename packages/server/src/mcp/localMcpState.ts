import {
  type ConnectorStatus,
  type InstanceId,
  type InstanceView,
  type LocalMcpServer,
  localMcpKey,
  type ProjectId,
  type ThreadId,
} from "@codeforge/contracts";
import type { LocalMcpConfig } from "@codeforge/core";
import type { LocalMcpEntry } from "./localServers.ts";

/**
 * This machine's MCP servers as Claude accounts see them (decision 280). The full configurations
 * stay here; accounts get each server's name, source, transport and the state their sessions last
 * read, and sessions get the full configuration of the servers turned on for their account:
 * those every thread can use and those of the thread's own project, which win a shared name
 * (decision 311).
 */
export function createLocalMcpState(deps: {
  instances(): readonly Pick<InstanceView, "id" | "kind" | "localMcpOn">[];
  instance(id: InstanceId): Pick<InstanceView, "id" | "kind" | "localMcpOn"> | undefined;
  /** Reads the settings files again. */
  load(): LocalMcpEntry[];
  /** The project a thread belongs to, if any. */
  projectOf(threadId: ThreadId): ProjectId | null;
  submit(payload: { instanceId: InstanceId; servers: LocalMcpServer[] }): void;
}): {
  /** Reads the files again and updates every Claude account's list. */
  refresh(): void;
  /** Reads the files again; the account's turned-on servers that are still listed, to run. */
  onFor(id: InstanceId, threadId: ThreadId): Record<string, LocalMcpConfig>;
  /**
   * The hosts of the servers a thread can see that run elsewhere, by name, for their logos
   * (decision 326). A project file's are left out: its address is repository content.
   */
  remoteHosts(threadId: ThreadId): Record<string, string>;
  /** The state a session of the account, open on a thread, read for its local servers. */
  report(
    id: InstanceId,
    threadId: ThreadId,
    list: { name: string; status: ConnectorStatus }[],
  ): void;
} {
  let entries: LocalMcpEntry[] = [];
  const states = new Map<InstanceId, Map<string, ConnectorStatus>>();

  const publish = (id: InstanceId) => {
    const status = states.get(id);
    deps.submit({
      instanceId: id,
      servers: entries.map(({ name, source, transport, projectId, approval }) => {
        const state = status?.get(localMcpKey({ name, projectId, approval }));
        return {
          name,
          source,
          transport,
          ...(state ? { status: state } : {}),
          ...(projectId ? { projectId } : {}),
          ...(approval ? { approval } : {}),
        };
      }),
    });
  };
  const refresh = () => {
    entries = deps.load();
    for (const instance of deps.instances()) {
      if (instance.kind === "claude") publish(instance.id);
    }
  };

  /** The entries a thread's sessions can use, by name: its project's own over the shared ones. */
  const visible = (threadId: ThreadId): Map<string, LocalMcpEntry> => {
    const project = deps.projectOf(threadId);
    const byName = new Map<string, LocalMcpEntry>();
    for (const entry of entries) {
      if (!entry.projectId) byName.set(entry.name, entry);
    }
    for (const entry of entries) {
      if (project && entry.projectId === project) byName.set(entry.name, entry);
    }
    return byName;
  };

  return {
    refresh,
    onFor(id, threadId) {
      refresh();
      const instance = deps.instance(id);
      if (instance?.kind !== "claude") return {};
      const on = new Set(instance.localMcpOn);
      return Object.fromEntries(
        [...visible(threadId).values()]
          .filter((e) => on.has(localMcpKey(e)))
          .map((e) => [e.name, e.config]),
      );
    },
    remoteHosts(threadId) {
      const hosts: Record<string, string> = {};
      for (const entry of visible(threadId).values()) {
        if (entry.projectId || entry.config.type === "stdio") continue;
        try {
          hosts[entry.name] = new URL(entry.config.url).hostname;
        } catch {
          // An address that does not parse gives no logo.
        }
      }
      return hosts;
    },
    report(id, threadId, list) {
      const instance = deps.instance(id);
      if (instance?.kind !== "claude") return;
      // Only what this thread's sessions can use is replaced: another project's states stay.
      const seen = visible(threadId);
      const status = states.get(id) ?? new Map<string, ConnectorStatus>();
      for (const entry of seen.values()) status.delete(localMcpKey(entry));
      for (const s of list) {
        const entry = seen.get(s.name);
        if (entry) status.set(localMcpKey(entry), s.status);
      }
      states.set(id, status);
      publish(id);
    },
  };
}
