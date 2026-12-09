import { createRootRoute, createRoute, createRouter } from "@tanstack/react-router";
import { AppShell } from "./components/AppShell.tsx";
import { PairPage } from "./components/auth/PairPage.tsx";
import { Home } from "./components/Home.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { SchedulesPage } from "./components/SchedulesPage.tsx";
import { AccountsPage } from "./components/settings/AccountsPage.tsx";
import { AppearancePage } from "./components/settings/AppearancePage.tsx";
import { DevicesPage } from "./components/settings/DevicesPage.tsx";
import { GeneralPage } from "./components/settings/GeneralPage.tsx";
import { KeybindingsPage } from "./components/settings/KeybindingsPage.tsx";
import { ThreadsPage } from "./components/settings/ThreadsPage.tsx";
import { ThreadPage } from "./components/ThreadPage.tsx";

const rootRoute = createRootRoute({ component: AppShell });

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Home });

const threadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/thread/$threadId",
  component: ThreadPage,
});

const accountsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/accounts",
  component: AccountsPage,
});

const devicesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/devices",
  component: DevicesPage,
});

const generalRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/general",
  component: GeneralPage,
});

const threadsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/threads",
  component: ThreadsPage,
});

const keybindingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/keybindings",
  component: KeybindingsPage,
});

const appearanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/appearance",
  component: AppearancePage,
});

const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/schedules",
  component: SchedulesPage,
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
