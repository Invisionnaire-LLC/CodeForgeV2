import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { Bell, LayoutGrid, Settings } from "lucide-react";
import { type CSSProperties, lazy, Suspense, useEffect, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { useArtifacts } from "../board/artifacts.ts";
import { boardOf } from "../board/grid.ts";
import { useArranging } from "../board/useArranging.ts";
import { useSides } from "../board/useSides.ts";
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
import { AskTextDialog } from "./AskTextDialog.tsx";
import { useAskText } from "./askText.ts";
import { SignInScreen } from "./auth/PairPage.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { SidebarEdge } from "./SidebarEdge.tsx";
import { openSettings, useSettingsDialog } from "./settings/settingsDialog.ts";
import { SIDEBAR_RAIL } from "./sidebarWidth.ts";
import { ThemeBackdrop } from "./ThemeBackdrop.tsx";
import { ThemeParticles } from "./ThemeParticles.tsx";
import { useDisplayPrefs } from "./useDisplayPrefs.ts";
import { useNotifications } from "./useNotifications.ts";
import { useTopbarSlot } from "./useTopbarSlot.ts";

/** Browsers need a click to allow notifications; the desktop shell needs none. */
function NotifyButton() {
  const [permission, setPermission] = useState(() =>
    !desktop && "Notification" in window ? Notification.permission : "granted",
  );
  const ask = () => void Notification.requestPermission().then(setPermission);
  useAction("notifications.enable", ask, { enabled: permission === "default" });
  if (permission !== "default") return null;
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      className="inline-flex items-center gap-1.5"
      onClick={ask}
    >
      <Bell size={14} aria-hidden="true" />
      {t("notify.enable")}
    </Button>
  );
}

/**
 * Arrange mode from the top bar (decision 204), named for what people open it for: adding
 * modules (decision 325). It runs the palette's own action, so it is there
 * exactly when that is: on a thread page whose board can be arranged.
 */
function EditLayoutButton() {
  const arrange = useRegistry((s) => s.handlers["board.arrange"]?.at(-1));
  const arranging = useArranging((s) => s.on);
  if (!arrange) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="inline-flex items-center gap-1.5 text-foreground aria-pressed:bg-secondary"
      title={t("action.arrangeBoard")}
      aria-pressed={arranging}
      onClick={() => arrange.run()}
    >
      <LayoutGrid size={16} aria-hidden="true" />
      {t("board.addModules")}
    </Button>
  );
}

function ConnectionBadge() {
  const client = useClient();
  const status = useConnection((s) => s.status);
  if (status === "version-mismatch") {
    return (
      <div
        className="py-1.5 px-3 rounded-sm text-[13px] bg-destructive-surface text-destructive"
        role="alert"
      >
        {t("connection.versionMismatch")}
        <Button type="button" variant="link" onClick={() => window.location.reload()}>
          {t("connection.reload")}
        </Button>
      </div>
    );
  }
  // Only trouble shows: a live connection needs no badge (decision 184).
  if (status === "live") return null;
  const label = status === "connecting" ? t("connection.connecting") : t("connection.offline");
  return (
    <div
      className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground"
      role="status"
      aria-live="polite"
    >
      <span
        className={cn("size-2 rounded-full", status === "offline" ? "bg-destructive" : "bg-idle")}
        aria-hidden="true"
      />
      {label}
      {status === "offline" && (
        <Button type="button" variant="link" onClick={() => client.reconnectNow()}>
          {t("connection.retry")}
        </Button>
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
// The Usage window is opened now and then; it loads when first asked for.
const UsageDialog = lazy(() =>
  import("./UsageDialog.tsx").then((m) => ({ default: m.UsageDialog })),
);
// So is Settings, with the Schedules page's chunk (decisions 270, 324).
const SettingsDialog = lazy(() =>
  import("./settings/SettingsDialog.tsx").then((m) => ({ default: m.SettingsDialog })),
);

function useShellActions(admin: boolean) {
  const navigate = useNavigate();
  const toggleSide = useSides((s) => s.toggle);
  // A thread page offers this action for all three sides of its board (decision 194).
  const onThread = useRouterState({ select: (s) => s.location.pathname.startsWith("/thread/") });
  useShortcuts();
  useAction("settings.appearance", () => openSettings({ page: "/settings/appearance" }));
  useAction("settings.threads", () => openSettings({ page: "/settings/threads" }));
  useAction("onboarding.open", () => void navigate({ to: "/onboarding" }));
  useAction("schedules.open", () => void navigate({ to: "/schedules" }));
  useAction("palette.open", () => useRegistry.getState().setPaletteOpen(true));
  useAction("view.runUsage", () => {
    const prefs = useDisplayPrefs.getState();
    prefs.setRunUsage(!prefs.runUsage);
  });
  useAction("view.debug", () => {
    const prefs = useDisplayPrefs.getState();
    prefs.setDebug(!prefs.debug);
  });
  useAction("view.toolCalls", () => {
    const prefs = useDisplayPrefs.getState();
    prefs.setToolCallsOpen(!prefs.toolCallsOpen);
  });
  useAction("panel.left", () => toggleSide("left"), { enabled: !onThread });
  useAction("settings.open", () => openSettings({ page: "/settings/general" }));
  useAction("settings.keybindings", () => openSettings({ page: "/settings/keybindings" }));
  useAction("settings.accounts", () => openSettings({ page: "/settings/accounts" }), {
    enabled: admin,
  });
  useAction("settings.devices", () => openSettings({ page: "/settings/devices" }), {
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
  const status = useConnection((s) => s.status);
  // The connection's state on the page itself, for the desktop app's smoke test: a live
  // connection shows no badge to read (decisions 184, 201).
  useEffect(() => {
    document.documentElement.dataset.connection = status;
  }, [status]);
  const me = useFetchWhoAmI();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // Pairing happens before this browser can connect at all.
  if (pathname === "/pair") return <Outlet />;
  if (status === "unauthenticated" || status === "revoked") {
    return <SignInScreen revoked={status === "revoked"} />;
  }
  const admin = me === null || me.scopes.includes("admin");
  return <ShellBody admin={admin} me={me} />;
}

function ShellBody(props: { admin: boolean; me: ReturnType<typeof useFetchWhoAmI> }) {
  const { admin, me } = props;
  useShellActions(admin);
  // Usage opens over any page: from the top bar, the palette or its shortcut (decision 227).
  const [usageOpen, setUsageOpen] = useState(false);
  useAction("usage.open", () => setUsageOpen(true));
  // So do Settings, a window over the page you are on (decision 324).
  const settingsAt = useSettingsDialog((s) => s.at);
  const closeSettings = useSettingsDialog((s) => s.close);
  const asked = useAskText((s) => s.asked);
  // The left side this device hides is this sidebar, and on a thread page the board's too.
  const sidebarHidden = useSides((s) => s.hidden.left);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  // On a thread page the board may hold the projects list as a module; then the fixed sidebar
  // steps aside, and comes back if the module is removed (decision 191).
  const savedBoard = useShell((s) => s.board);
  // An open artifact stands in for the board, so the fixed sidebar is the one on screen
  // (decision 360). Arranging brings the board back.
  const arranging = useArranging((s) => s.on);
  const artifactsHere = useArtifacts(
    (s) => s.threadId !== null && pathname === `/thread/${s.threadId}`,
  );
  const artifacts = artifactsHere && !arranging;
  const artifactFull = useArtifacts((s) => s.full) && artifacts;
  const docked =
    !artifacts &&
    pathname.startsWith("/thread/") &&
    boardOf(savedBoard).tiles.some((tile) => tile.modules.some((m) => m.kind === "projects"));
  const setSlot = useTopbarSlot((s) => s.set);
  const setTools = useTopbarSlot((s) => s.setTools);
  // With the fixed sidebar on screen the brand sits over it.
  const fixedSidebar = !docked && !sidebarHidden;
  // The sidebar's width is this device's, set by dragging its edge (decision 219).
  const sidebarWidth = useDisplayPrefs((s) => s.sidebarWidth);
  // Folded to a rail it is one icon wide and has no edge to drag (decision 220).
  const rail = useDisplayPrefs((s) => s.sidebarRail) && !docked;
  const widths = {
    "--sidebar-width": `${rail ? SIDEBAR_RAIL : sidebarWidth}px`,
  } as CSSProperties;
  return (
    <WhoAmIProvider value={me}>
      <div className="flex h-full flex-col" style={widths}>
        <header
          data-cf="topbar"
          className="topbar flex h-11 flex-none items-center gap-2.5 pr-2.5 pl-(--topbar-pad) bg-(--topbar)"
        >
          <span
            data-cf="brand"
            className={cn(
              "flex-none text-[14px] font-semibold tracking-[-0.01em]",
              // With the sidebar under it, the brand takes the sidebar's width, so what the page
              // says of itself starts where the page does; over the rail the name is wider.
              fixedSidebar &&
                "w-[calc(var(--sidebar-width)+10px-var(--topbar-pad))] min-w-max narrow:w-auto",
            )}
          >
            {t("app.title")}
          </span>
          <div className="flex-1 min-w-0 flex items-center gap-2" ref={setSlot} />
          <span className="inline-flex items-center gap-0.5">
            <ConnectionBadge />
            <NotifyButton />
            <EditLayoutButton />
            {/* The sidebar's Usage button and new-thread account, wherever the sidebar is. */}
            <span className="contents" ref={setTools} />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-foreground aria-pressed:bg-secondary"
              aria-label={t("settings.title")}
              title={t("settings.title")}
              aria-pressed={settingsAt !== null}
              onClick={() => openSettings({ page: "/settings/general" })}
            >
              <Settings size={16} aria-hidden="true" />
            </Button>
          </span>
        </header>
        <div
          data-cf="stage"
          className={cn(
            "relative flex min-h-0 flex-1 border-t border-border bg-(--board-canvas) [--board-canvas:var(--canvas)] narrow:flex-col",
            sidebarHidden && "sidebar-hidden",
            artifacts && "artifacts-open",
          )}
        >
          <ThemeBackdrop />
          {!docked && !artifactFull && <Sidebar />}
          {!docked && !artifactFull && !rail && <SidebarEdge />}
          <main
            data-cf="main"
            className="m-1.5 flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-sm bg-card [box-shadow:0_0_0_1px_var(--card-border)] has-data-[slot=board]:m-0 has-data-[slot=board]:rounded-none has-data-[slot=board]:bg-transparent has-data-[slot=board]:[box-shadow:none]"
          >
            <Outlet />
          </main>
        </div>
        <ThemeParticles />
        <Palette />
        <ThemePicker />
        {usageOpen && (
          <Suspense fallback={null}>
            <UsageDialog onClose={() => setUsageOpen(false)} />
          </Suspense>
        )}
        {settingsAt && (
          <Suspense fallback={null}>
            <SettingsDialog at={settingsAt} onClose={closeSettings} />
          </Suspense>
        )}
        {asked && <AskTextDialog question={asked} onAnswer={asked.answer} />}
      </div>
    </WhoAmIProvider>
  );
}
