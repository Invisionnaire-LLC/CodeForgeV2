import {
  type CodeForgeClient,
  type ConnectionState,
  createClient,
  httpHistorySource,
  httpTicketSource,
  type ShellState,
  sameOriginSocketUrl,
  type ThreadState,
  webSocketTransport,
} from "@codeforge/client-runtime";
import type { ThreadId, WhoAmI } from "@codeforge/contracts";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { frameOrTimer } from "./frame.ts";

const ClientContext = createContext<CodeForgeClient | null>(null);

/** The desktop shell's bridge (preload): it hands the renderer this computer's token (08). */
interface DesktopBridge {
  getToken(): Promise<string | null>;
  onDeepLink(listener: (path: string) => void): () => void;
  notify(input: { title: string; body: string; path: string }): void;
  /** The window buttons sit inside the top bar (macOS desktop app). */
  insetTitleBar?: boolean;
  onFullScreen?(listener: (fullScreen: boolean) => void): () => void;
  /** The system folder picker (desktop app); null when the user cancels. */
  pickFolder?(): Promise<string | null>;
}

export const desktop: DesktopBridge | null =
  (window as unknown as { codeforgeDesktop?: DesktopBridge }).codeforgeDesktop ?? null;

const TOKEN_KEY = "codeforge.deviceToken";

/** This browser's device token, from pairing. Stored per origin; never put in a URL. */
export const deviceToken = {
  get: () => window.localStorage.getItem(TOKEN_KEY),
  set: (token: string) => window.localStorage.setItem(TOKEN_KEY, token),
  clear: () => window.localStorage.removeItem(TOKEN_KEY),
};

export function createAppClient(): CodeForgeClient {
  const origin = window.location.origin;
  return createClient({
    transport: webSocketTransport(sameOriginSocketUrl(window.location)),
    getTicket: async () => {
      const token = desktop ? await desktop.getToken() : deviceToken.get();
      return httpTicketSource(origin, () => token)();
    },
    fetchHistory: httpHistorySource(origin, async () =>
      desktop ? await desktop.getToken() : deviceToken.get(),
    ),
    appVersion: "0.0.0",
    requestFrame: frameOrTimer(),
  });
}

const WhoAmIContext = createContext<WhoAmI | null>(null);
export const WhoAmIProvider = WhoAmIContext.Provider;

/** What this device may do; controls it lacks are hidden (the server checks every call). */
export function useWhoAmI(): WhoAmI | null {
  return useContext(WhoAmIContext);
}

/** Fetched once per live connection by the app shell. */
export function useFetchWhoAmI(): WhoAmI | null {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const [me, setMe] = useState<WhoAmI | null>(null);
  useEffect(() => {
    if (!live) return;
    let current = true;
    client.call("auth.whoami", {}).then(
      (r) => {
        if (current) setMe(r as WhoAmI);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, live]);
  return me;
}

export function useCan(scope: WhoAmI["scopes"][number]): boolean {
  const me = useWhoAmI();
  // Until known, assume yes: the server refuses anything the device may not do.
  return me === null || me.scopes.includes(scope);
}

export function ClientProvider(props: { client: CodeForgeClient; children: ReactNode }) {
  return <ClientContext.Provider value={props.client}>{props.children}</ClientContext.Provider>;
}

export function useClient(): CodeForgeClient {
  const client = useContext(ClientContext);
  if (!client) throw new Error("useClient outside ClientProvider");
  return client;
}

export function useShell<T>(selector: (state: ShellState) => T): T {
  return useStore(useClient().shell, selector);
}

export function useConnection<T>(selector: (state: ConnectionState) => T): T {
  return useStore(useClient().connection, selector);
}

/**
 * Holds a thread subscription while the component is mounted (the subscription is the external
 * system this effect syncs). Children select from the store with narrow selectors.
 */
export function useThreadStore(threadId: ThreadId): StoreApi<ThreadState> | null {
  const client = useClient();
  const [opened, setOpened] = useState<{ id: ThreadId; store: StoreApi<ThreadState> } | null>(null);
  useEffect(() => {
    const handle = client.openThread(threadId);
    setOpened({ id: threadId, store: handle.store });
    return () => {
      setOpened(null);
      handle.release();
    };
  }, [client, threadId]);
  // On a change of thread the first render still holds the last one's store: never hand that out.
  return opened?.id === threadId ? opened.store : null;
}
