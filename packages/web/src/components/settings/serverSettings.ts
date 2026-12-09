import { ServiceCallError } from "@codeforge/client-runtime";
import type { EnvironmentSettings } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { create } from "zustand";
import { useClient, useConnection } from "../../client.tsx";
import { errorText } from "../../i18n/t.ts";

/**
 * The server's settings as last read or written here, shared so the sidebar shows the default
 * for new threads the Threads page just set (decision 246).
 */
const useStore = create<{ settings: EnvironmentSettings | null }>(() => ({ settings: null }));

export function useServerSettings() {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const settings = useStore((s) => s.settings);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!live) return;
    client.call("settings.get", {}).then(
      (r) => useStore.setState({ settings: r as EnvironmentSettings }),
      (e: unknown) => setError(errorText(e instanceof ServiceCallError ? e.code : "internal")),
    );
  }, [client, live]);
  const change = async (values: Partial<EnvironmentSettings>) => {
    setError(null);
    try {
      const next = (await client.call("settings.set", { values })) as EnvironmentSettings;
      useStore.setState({ settings: next });
    } catch (e) {
      setError(errorText(e instanceof ServiceCallError ? e.code : "internal"));
    }
  };
  return { settings, error, change };
}
