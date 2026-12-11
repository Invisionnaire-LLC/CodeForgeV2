import type { Reducer } from "./index.ts";

export const instanceReducers: {
  "instance.added": Reducer<"instance.added">;
  "instance.updated": Reducer<"instance.updated">;
  "instance.removed": Reducer<"instance.removed">;
  "instance.authChanged": Reducer<"instance.authChanged">;
  "instance.catalogChanged": Reducer<"instance.catalogChanged">;
  "instance.connectorsChanged": Reducer<"instance.connectorsChanged">;
  "instance.connectorsOffChanged": Reducer<"instance.connectorsOffChanged">;
  "instance.localMcpChanged": Reducer<"instance.localMcpChanged">;
  "instance.localMcpOnChanged": Reducer<"instance.localMcpOnChanged">;
  "instance.limitsUpdated": Reducer<"instance.limitsUpdated">;
  "instance.healthChanged": Reducer<"instance.healthChanged">;
} = {
  "instance.added": ({ instance }, { write }) => {
    write.insertInstance(instance);
  },
  "instance.updated": ({ instanceId, ...patch }, { write }) => {
    write.updateInstance(
      instanceId,
      Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
    );
  },
  "instance.removed": ({ instanceId }, { write }) => {
    write.deleteInstance(instanceId);
  },
  "instance.authChanged": ({ instanceId, authState, identity, gateway }, { write }) => {
    write.updateInstance(instanceId, { authState, identity, gateway: gateway ?? null });
  },
  "instance.catalogChanged": ({ instanceId, catalog }, { write }) => {
    write.updateInstance(instanceId, { catalog });
  },
  "instance.connectorsChanged": ({ instanceId, connectors }, { write }) => {
    write.updateInstance(instanceId, { connectors });
  },
  "instance.connectorsOffChanged": ({ instanceId, connectorsOff }, { write }) => {
    write.updateInstance(instanceId, { connectorsOff });
  },
  "instance.localMcpChanged": ({ instanceId, servers }, { write }) => {
    write.updateInstance(instanceId, { localMcp: servers });
  },
  "instance.localMcpOnChanged": ({ instanceId, on }, { write }) => {
    write.updateInstance(instanceId, { localMcpOn: on });
  },
  "instance.limitsUpdated": ({ instanceId, limits }, { write }) => {
    write.updateInstance(instanceId, { limits });
  },
  "instance.healthChanged": ({ instanceId, detail, ...rest }, { write }) => {
    write.updateInstance(instanceId, { ...rest, ...(detail === null ? {} : { detail }) });
  },
};
