import type { ThreadStatus } from "@codeforge/contracts";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { desktop, useClient } from "../client.tsx";
import { t } from "../i18n/t.ts";

/**
 * Asks, finished runs and failures notify when their thread is not on screen (10): through the
 * desktop shell's native notifications, or the browser's once the user allowed them.
 */
export function useNotifications() {
  const client = useClient();
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const visibleRef = useRef(pathname);
  visibleRef.current = pathname;

  useEffect(() => {
    let last = new Map<string, ThreadStatus>(
      Object.values(client.shell.getState().threads).map((th) => [th.id, th.status]),
    );
    return client.shell.subscribe((state) => {
      const next = new Map<string, ThreadStatus>();
      for (const thread of Object.values(state.threads)) {
        next.set(thread.id, thread.status);
        const before = last.get(thread.id);
        if (before === undefined || before === thread.status) continue;
        const path = `/thread/${thread.id}`;
        const onScreen = visibleRef.current === path && document.visibilityState === "visible";
        if (onScreen) continue;
        const body =
          thread.status === "needs-input"
            ? t("notify.needsInput")
            : thread.status === "error"
              ? t("notify.failed")
              : before === "running" && thread.status === "idle"
                ? t("notify.finished")
                : null;
        if (!body) continue;
        if (desktop) {
          desktop.notify({ title: thread.title, body, path });
        } else if ("Notification" in window && Notification.permission === "granted") {
          const n = new Notification(thread.title, { body, tag: thread.id });
          n.onclick = () => {
            window.focus();
            void navigate({ to: "/thread/$threadId", params: { threadId: thread.id } });
            n.close();
          };
        }
      }
      last = next;
    });
  }, [client, navigate]);

  // Deep links and notification clicks from the desktop shell.
  useEffect(() => {
    if (!desktop) return;
    return desktop.onDeepLink((path) => {
      const match = path.match(/^\/?thread\/([\w-]+)/);
      if (match?.[1]) void navigate({ to: "/thread/$threadId", params: { threadId: match[1] } });
      else void navigate({ to: "/" });
    });
  }, [navigate]);
}
