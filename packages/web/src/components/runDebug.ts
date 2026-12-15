import type { MessageKey } from "../i18n/en.ts";
import { t } from "../i18n/t.ts";

/** One line of a run's details in debug mode. */
export interface DebugRow {
  label: MessageKey;
  value: string;
  /** Something the user should look at, such as a different model than the one asked for. */
  warn: boolean;
}

export interface RunDebugInput {
  /** What the agent reported for the run (the usage item's `debug`); null when it reported none. */
  reported: Record<string, unknown> | null;
  /** How long the agent says the turn took, from the usage item; null when it did not say. */
  agentMs: number | null;
  /** The thread's account, as CodeForge knows it. */
  account: { label: string; kind: string; homeDir: string | null } | null;
  /** The model and effort the thread asks for; null is the account's default. */
  asked: { model: string | null; effort: string | null };
  run: {
    id: string;
    attempt: number;
    createdAt: number;
    startedAt: number | null;
    endedAt: number | null;
  };
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.length > 0 ? value : null;
const count = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;
const list = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
const seconds = (ms: number): string => (ms / 1000).toFixed(1);
const tokens = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const join = (parts: (string | null | false)[]): string =>
  parts.filter((part): part is string => typeof part === "string" && part.length > 0).join(" · ");

/**
 * True when the thread asks for one model family and another answered. Only the plain family
 * names are compared: "opusplan" and the like answer with more than one model by design.
 */
export function modelMismatch(asked: string | null, answered: readonly string[]): boolean {
  if (!asked || answered.length === 0) return false;
  const family = /^(?:claude-)?(fable|opus|sonnet|haiku)(?![a-z])/.exec(asked.toLowerCase())?.[1];
  if (!family) return false;
  return !answered.some((model) => model.toLowerCase().includes(family));
}

/**
 * A run's details for debug mode: the model that answered, the account, speed, timings, tokens
 * and ids. Every value is what the agent or CodeForge recorded; a detail nobody reported is left
 * out, and a row with nothing to say is dropped (decision 213).
 */
export function debugRows(input: RunDebugInput): DebugRow[] {
  const r = input.reported ?? {};
  const account = typeof r.account === "object" && r.account ? (r.account as typeof r) : {};
  const answered = list(r.models);
  const mismatch = modelMismatch(input.asked.model, answered);
  const key = text(r.apiKeySource);
  const { run } = input;
  const rows: DebugRow[] = [
    {
      label: "debug.model",
      warn: mismatch,
      value: join([
        answered.join(", ") || text(r.sessionModel) || t("debug.notReported"),
        t("debug.askedFor", { model: input.asked.model ?? t("debug.default") }),
        mismatch && t("debug.mismatch"),
        list(r.subagentModels).length > 0 &&
          t("debug.subagents", { models: list(r.subagentModels).join(", ") }),
      ]),
    },
    {
      label: "debug.account",
      warn: false,
      value: join([
        input.account && `${input.account.label} (${input.account.kind})`,
        text(account.email),
        text(account.subscriptionType) &&
          t("debug.plan", { plan: text(account.subscriptionType) ?? "" }),
        text(account.organization),
        text(account.apiProvider),
        key === null
          ? null
          : key === "none"
            ? t("debug.credentialLogin")
            : t("debug.credentialKey", { source: key }),
        input.account?.homeDir ? t("debug.home", { path: input.account.homeDir }) : null,
      ]),
    },
    {
      label: "debug.speed",
      warn: false,
      value: join([
        text(r.fastMode) && t("debug.fastMode", { state: text(r.fastMode) ?? "" }),
        text(r.serviceTier) && t("debug.tier", { tier: text(r.serviceTier) ?? "" }),
      ]),
    },
    {
      label: "debug.timing",
      warn: false,
      value: join([
        run.endedAt !== null
          ? t("debug.total", { seconds: seconds(Math.max(0, run.endedAt - run.createdAt)) })
          : null,
        run.startedAt !== null
          ? t("debug.waited", { seconds: seconds(Math.max(0, run.startedAt - run.createdAt)) })
          : null,
        input.agentMs !== null ? t("debug.agent", { seconds: seconds(input.agentMs) }) : null,
        count(r.firstTokenMs) !== null
          ? t("debug.firstToken", { seconds: seconds(count(r.firstTokenMs) ?? 0) })
          : null,
        count(r.turns) !== null ? t("debug.turns", { count: count(r.turns) ?? 0 }) : null,
      ]),
    },
    {
      label: "debug.tokens",
      warn: false,
      value: join([
        count(r.newInputTokens) !== null
          ? t("debug.newInput", { tokens: tokens(count(r.newInputTokens) ?? 0) })
          : null,
        count(r.cacheReadTokens) !== null
          ? t("debug.cacheRead", { tokens: tokens(count(r.cacheReadTokens) ?? 0) })
          : null,
        count(r.cacheWriteTokens) !== null
          ? t("debug.cacheWrite", { tokens: tokens(count(r.cacheWriteTokens) ?? 0) })
          : null,
      ]),
    },
    {
      label: "debug.session",
      warn: false,
      value: join([
        text(r.sessionId) && t("debug.sessionId", { id: text(r.sessionId) ?? "" }),
        text(r.cliVersion) && t("debug.cli", { version: text(r.cliVersion) ?? "" }),
        (text(r.effort) ?? input.asked.effort) &&
          t("debug.effort", { effort: text(r.effort) ?? input.asked.effort ?? "" }),
        text(r.permissionMode) && t("debug.mode", { mode: text(r.permissionMode) ?? "" }),
        t("debug.run", { id: run.id, attempt: run.attempt }),
      ]),
    },
  ];
  return rows.filter((row) => row.value.length > 0);
}
