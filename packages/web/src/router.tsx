import {
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
  redirect,
} from "@tanstack/react-router";
import { AppShell } from "./components/AppShell.tsx";
import { PairPage } from "./components/auth/PairPage.tsx";
import { Home } from "./components/Home.tsx";
import { Onboarding } from "./components/Onboarding.tsx";
import { openSettings, settingsTargetOf } from "./components/settings/settingsDialog.ts";
import { ThreadPage } from "./components/ThreadPage.tsx";

const rootRoute = createRootRoute({ component: AppShell });

const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: "/", component: Home });

const threadRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/thread/$threadId",
  component: ThreadPage,
});

/** Schedules is opened now and then: it loads when first opened, with Settings (decision 270). */
const schedulesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/schedules",
  component: lazyRouteComponent(
    () => import("./components/settings/SettingsDialog.tsx"),
    "SchedulesPage",
  ),
});

/**
 * Settings are a window over the page you are on, not pages of their own (decision 324): an old
 * Settings address opens that window over the home page.
 */
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings/$",
  beforeLoad: ({ location }) => {
    openSettings(
      settingsTargetOf(location.pathname, location.hash) ?? { page: "/settings/general" },
    );
    throw redirect({ to: "/" });
  },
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
    settingsRoute,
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
