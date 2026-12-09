import type { RunView } from "@codeforge/contracts";
import { t } from "../i18n/t.ts";

/**
 * What a live run says it is doing: its provider starting, the turn's first request waiting for
 * an answer, the agent compacting its conversation, the model thinking, or work in progress.
 * `working` is false while nothing but reasoning is in progress.
 */
export function runActivity(
  run: Pick<RunView, "status" | "startup" | "stopRequestedAt">,
  now: { provider: string | null; working: boolean },
): string {
  if (run.stopRequestedAt !== null) return t("run.stopRequested");
  const { provider } = now;
  if (run.status === "starting") {
    return provider ? t("run.startingProvider", { provider }) : t("run.starting");
  }
  if (run.status !== "running") return t(`run.${run.status}`);
  if (run.startup === "compacting") return t("run.compacting");
  if (run.startup === "connecting") {
    return provider ? t("run.connectingProvider", { provider }) : t("run.connecting");
  }
  return now.working ? t("run.running") : t("run.thinking");
}

/**
 * Whether a live run is doing something on its own, so its chip moves. A run waiting for the
 * user's answer is still, unless a stop was asked for.
 */
export function runBusy(run: Pick<RunView, "status" | "stopRequestedAt">): boolean {
  return run.status !== "waiting" || run.stopRequestedAt !== null;
}
