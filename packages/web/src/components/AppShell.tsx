import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Bell, CalendarClock, MonitorSmartphone, Settings, Users } from "lucide-react";
import { useEffect, useState } from "react";
import {
  desktop,
  useClient,
  useConnection,
  useFetchWhoAmI,
  useShell,
  WhoAmIProvider,
} from "../client.tsx";
import { Palette, useShortcuts } from "../commands/Palette.tsx";
import { useAction, useRegistry } from "../commands/registry.ts";
import { t } from "../i18n/t.ts";
import { useApplyTheme } from "../theme/apply.ts";
import { ThemePicker } from "../theme/ThemePicker.tsx";
import { SignInScreen } from "./auth/PairPage.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { useNotifications } from "./useNotifications.ts";

/** Browsers need a click to allow notifications; the desktop shell needs none. */
function NotifyButton() {
  const [permission, setPermission] = useState(() =>
    !desktop && "Notification" in window ? Notification.permission : "granted",
  );
  const ask = () => void Notification.requestPermission().then(setPermission);
  useAction("notifications.enable", ask, { enabled: permission === "default" });
  if (permission !== "default") return null;
  return (
    <button type="button" className="link-button small icon-label" onClick={ask}>
      <Bell size={14} aria-hidden="true" />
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

/** App-wide actions for the palette and shortcuts (10, S71). */
function useShellActions(admin: boolean, toggleSidebar: () => void) {
  const navigate = useNavigate();
  useShortcuts();
  useAction("settings.appearance", () => void navigate({ to: "/settings/appearance" }));
  useAction("onboarding.open", () => void navigate({ to: "/onboarding" }));
  useAction("schedules.open", () => void navigate({ to: "/schedules" }));
  useAction("palette.open", () => useRegistry.getState().setPaletteOpen(true));
  useAction("panel.left", toggleSidebar);
  useAction("settings.open", () => void navigate({ to: "/settings/general" }));
  useAction("settings.keybindings", () => void navigate({ to: "/settings/keybindings" }));
  useAction("settings.accounts", () => void navigate({ to: "/settings/accounts" }), {
    enabled: admin,
  });
  useAction("settings.devices", () => void navigate({ to: "/settings/devices" }), {
    enabled: admin,
  });
}

export function AppShell() {
  useConnectionProbe();
  useNotifications();
  // The chosen theme applies before anything else draws (10, themes).
  const themes = useShell((s) => s.themes);
  const themesLoaded = useShell((s) => s.loaded);
  useApplyTheme(themes, themesLoaded);
  const [sidebarHidden, setSidebarHidden] = useState(
    () => localStorage.getItem("codeforge.sidebarHidden") === "1",
  );
  const toggleSidebar = () =>
    setSidebarHidden((hidden) => {
      localStorage.setItem("codeforge.sidebarHidden", hidden ? "0" : "1");
      return !hidden;
    });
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
    <ShellBody admin={admin} me={me} sidebarHidden={sidebarHidden} toggleSidebar={toggleSidebar} />
  );
}

function ShellBody(props: {
  admin: boolean;
  me: ReturnType<typeof useFetchWhoAmI>;
  sidebarHidden: boolean;
  toggleSidebar(): void;
}) {
  const { admin, me } = props;
  useShellActions(admin, props.toggleSidebar);
  return (
    <WhoAmIProvider value={me}>
      <div className="app">
        <header className="topbar">
          <span className="brand">{t("app.title")}</span>
          <span className="topbar-actions">
            <NotifyButton />
            <Link to="/schedules" className="link-button small icon-label">
              <CalendarClock size={14} aria-hidden="true" />
              {t("schedules.title")}
            </Link>
            {admin && (
              <>
                <Link to="/settings/accounts" className="link-button small icon-label">
                  <Users size={14} aria-hidden="true" />
                  {t("accounts.title")}
                </Link>
                <Link to="/settings/devices" className="link-button small icon-label">
                  <MonitorSmartphone size={14} aria-hidden="true" />
                  {t("devices.title")}
                </Link>
                <Link to="/settings/general" className="link-button small icon-label">
                  <Settings size={14} aria-hidden="true" />
                  {t("settings.title")}
                </Link>
              </>
            )}
            {me && me.kind === "paired" && <span className="chip">{me.label}</span>}
            <ConnectionBadge />
          </span>
        </header>
        <div className={`workspace${props.sidebarHidden ? " sidebar-hidden" : ""}`}>
          <Sidebar />
          <main className="card chat-card">
            <Outlet />
          </main>
        </div>
        <Palette />
        <ThemePicker />
      </div>
    </WhoAmIProvider>
  );
}
