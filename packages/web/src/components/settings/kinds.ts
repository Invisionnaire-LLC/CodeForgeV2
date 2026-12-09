import { ACP_CUSTOM, acpAgent, acpAgentId } from "@codeforge/contracts";
import { t } from "../../i18n/t.ts";

export const KINDS = [
  { kind: "claude", label: "Claude Code" },
  { kind: "codex", label: "Codex" },
] as const;

/** How an account kind is named: a first-party provider, a known ACP agent, or a custom one. */
export function kindLabel(kind: string): string {
  const provider = KINDS.find((k) => k.kind === kind);
  if (provider) return provider.label;
  if (acpAgentId(kind) === ACP_CUSTOM) return t("accounts.acpCustom");
  return acpAgent(kind)?.label ?? kind;
}
