import { Link, Outlet, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { desktop, useClient, useConnection, useFetchWhoAmI, WhoAmIProvider } from "../client.tsx";
import { t } from "../i18n/t.ts";
import { SignInScreen } from "./auth/PairPage.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { useNotifications } from "./useNotifications.ts";

/** Browsers need a click to allow notifications; the desktop shell needs none. */
function NotifyButton() {
  const [permission, setPermission] = useState(() =>
    !desktop && "Notification" in window ? Notification.permission : "granted",
  );
  if (permission !== "default") return null;
  return (
    <button
      type="button"
      className="link-button small"
      onClick={() => void Notification.requestPermission().then(setPermission)}
    >
      {t("notify.enable")}
    </button>
  );
}

function ConnectionBadge() {
  const client = useClient();
  const status = useConnection((s) => s.status);
  if (status === "version-mismatch") {
    return (
      <div className="banner banner-error" role="alert">
        {t("connection.versionMismatch")}
        <button type="button" className="link-button" onClick={() => window.location.reload()}>
          {t("connection.reload")}
        </button>
      </div>
    );
  }
  const label =
    status === "live"
      ? t("connection.live")
      : status === "connecting"
        ? t("connection.connecting")
        : t("connection.offline");
  return (
    <div className={`connection connection-${status}`} role="status" aria-live="polite">
      <span className="connection-dot" aria-hidden="true" />
      {label}
      {status === "offline" && (
        <button type="button" className="link-button" onClick={() => client.reconnectNow()}>
          {t("connection.retry")}
        </button>
      )}
    </div>
  );
}

/**
 * Probes the connection when the window regains focus or the network comes back: after sleep the
 * socket may be dead without anyone having noticed (09).
 */
function useConnectionProbe() {
  const client = useClient();
  useEffect(() => {
    const probe = () => client.probe();
    const onVisible = () => {
      if (document.visibilityState === "visible") probe();
    };
    window.addEventListener("focus", probe);
    window.addEventListener("online", probe);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", probe);
      window.removeEventListener("online", probe);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client]);
}

export function AppShell() {
  useConnectionProbe();
  useNotifications();
  const status = useConnection((s) => s.status);
  const me = useFetchWhoAmI();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Pairing happens before this browser can connect at all.
  if (pathname === "/pair") return <Outlet />;
  if (status === "unauthenticated" || status === "revoked") {
    return <SignInScreen revoked={status === "revoked"} />;
  }
  const admin = me === null || me.scopes.includes("admin");
  return (
    <WhoAmIProvider value={me}>
      <div className="app">
        <header className="topbar">
          <span className="brand">{t("app.title")}</span>
          <span className="topbar-actions">
            <NotifyButton />
            {admin && (
              <>
                <Link to="/settings/accounts" className="link-button small">
                  {t("accounts.title")}
                </Link>
                <Link to="/settings/devices" className="link-button small">
                  {t("devices.title")}
                </Link>
                <Link to="/settings/general" className="link-button small">
                  {t("settings.title")}
                </Link>
              </>
            )}
            {me && me.kind === "paired" && <span className="chip">{me.label}</span>}
            <ConnectionBadge />
          </span>
        </header>
        <div className="workspace">
          <Sidebar />
          <main className="card chat-card">
            <Outlet />
          </main>
        </div>
      </div>
    </WhoAmIProvider>
  );
}
