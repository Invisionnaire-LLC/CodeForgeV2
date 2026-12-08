import { acpAgentId, type InstanceView } from "@codeforge/contracts";

type Account = Pick<InstanceView, "kind" | "enabled" | "available" | "authState">;

/**
 * How an account stands, for its chip: off, unavailable, ready, or the state of its sign-in. The
 * replay account has no sign-in, and ACP has no passive check, so an agent is ready until it
 * asks for sign-in.
 */
export function accountStatus(instance: Account): {
  state: "off" | "unavailable" | "ready" | InstanceView["authState"];
  tone: "ok" | "warn" | "muted";
} {
  if (!instance.enabled) return { state: "off", tone: "muted" };
  if (!instance.available) return { state: "unavailable", tone: "muted" };
  const acp = acpAgentId(instance.kind) !== null;
  if (instance.kind === "replay" || (acp && instance.authState === "unknown"))
    return { state: "ready", tone: "ok" };
  return {
    state: instance.authState,
    tone:
      instance.authState === "ok" ? "ok" : instance.authState === "needs-login" ? "warn" : "muted",
  };
}
