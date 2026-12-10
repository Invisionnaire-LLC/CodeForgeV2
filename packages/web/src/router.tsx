import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from "@tanstack/react-router";
import { AppShell } from "./components/AppShell.tsx";
import { PairPage } from "./components/auth/PairPage.tsx";
import { Home } from "./components/Home.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { ThreadPage } from "./components/ThreadPage.tsx";

const rootRoute = createRootRoute({ component: AppShell });

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Home });

const threadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/thread/$threadId",
  component: ThreadPage,
});

/**
 * Settings and Schedules are opened now and then: they load when first opened, all from the
 * Accounts page's chunk (decision 270).
 */
const settingsPage = (
  name:
    | "AccountPage"
    | "AccountsPage"
    | "AppearancePage"
    | "DevicesPage"
    | "GeneralPage"
    | "KeybindingsPage"
    | "SchedulesPage"
    | "ThreadsPage",
) => lazyRouteComponent(() => import("./components/settings/AccountsPage.tsx"), name);

const accountsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/accounts",
  component: settingsPage("AccountsPage"),
});

/** One account's settings (decision 279). */
const accountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/accounts/$instanceId",
  component: settingsPage("AccountPage"),
});

const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/devices",
  component: settingsPage("DevicesPage"),
});

const generalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/general",
  component: settingsPage("GeneralPage"),
});

const threadsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/threads",
  component: settingsPage("ThreadsPage"),
});

const keybindingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/keybindings",
  component: settingsPage("KeybindingsPage"),
});

const appearanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/appearance",
  component: settingsPage("AppearancePage"),
});

const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/schedules",
  component: settingsPage("SchedulesPage"),
});

const onboardingRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/onboarding",
  component: Onboarding,
});

const pairRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/pair",
  component: PairPage,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    accountRoute,
    indexRoute,
    threadRoute,
    accountsRoute,
    devicesRoute,
    generalRoute,
    threadsRoute,
    keybindingsRoute,
    appearanceRoute,
    schedulesRoute,
    onboardingRoute,
    pairRoute,
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
