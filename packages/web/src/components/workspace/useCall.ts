import { ServiceCallError } from "@codeforge/client-runtime";
import { useEffect, useState } from "react";
import { useClient, useConnection } from "../../client.tsx";

export interface CallState<T> {
  data: T | null;
  error: ServiceCallError | null;
  loading: boolean;
}

/**
 * A service call kept in sync with its inputs (the server is the external system). `key` changes
 * refetch; a null key skips the call. Stale replies from an older key are dropped.
 */
export function useCall<T>(
  method: string,
  params: unknown,
  requested: string | null,
): CallState<T> {
  const client = useClient();
  // Calls wait for a live connection, and run again after a reconnect.
  const live = useConnection((s) => s.status === "live");
  const key = live ? requested : null;
  const [state, setState] = useState<CallState<T>>({
    data: null,
    error: null,
    loading: key !== null,
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for `params`.
  useEffect(() => {
    if (key === null) {
      setState({ data: null, error: null, loading: false });
      return;
    }
    let current = true;
    setState((s) => ({ ...s, loading: true }));
    client.call(method, params).then(
      (data) => {
        if (current) setState({ data: data as T, error: null, loading: false });
      },
      (error: unknown) => {
        if (!current) return;
        setState({
          data: null,
          error:
            error instanceof ServiceCallError
              ? error
              : new ServiceCallError({ code: "internal", message: String(error) }),
          loading: false,
        });
      },
    );
    return () => {
      current = false;
    };
  }, [client, method, key]);
  return state;
}
