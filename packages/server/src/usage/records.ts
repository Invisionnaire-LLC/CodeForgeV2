/**
 * What one request to a model used, read from a CLI's own session history (decision 229). The
 * parsers here are pure: a line's parsed JSON in, records out.
 */
export type UsageSpeed = "standard" | "fast" | "ultrafast";

export interface UsageRecord {
  /** The account kind that made the request: "claude", "codex", or an ACP agent's kind. */
  provider: string;
  /** The account that made it, when known (decision 267); "" or absent when not. */
  account?: string;
  at: number;
  model: string;
  session: string;
  /** Input that was neither read from nor written to the provider's cache. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  /** The part of `cacheWrite` kept for an hour, which costs more than the five-minute kind. */
  cacheWrite1h: number;
  output: number;
  speed: UsageSpeed;
  /** A cost the agent itself reported, when it did. */
  reportedCostUsd: number | null;
  /** The same request can appear on several lines and in several files; one key is counted once. */
  key: string | null;
}

type Json = Record<string, unknown>;

const object = (value: unknown): Json | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const tokens = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

function timestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : at;
}

/** Claude Code writes this model on local placeholders that never reached the API. */
const SYNTHETIC = "<synthetic>";

function claudeTokens(usage: Json) {
  const cacheWrite = tokens(usage.cache_creation_input_tokens);
  return {
    input: tokens(usage.input_tokens),
    cacheRead: tokens(usage.cache_read_input_tokens),
    cacheWrite,
    cacheWrite1h: Math.min(
      cacheWrite,
      tokens(object(usage.cache_creation)?.ephemeral_1h_input_tokens),
    ),
    // Thinking is part of the output Anthropic bills; it is not listed apart.
    output: tokens(usage.output_tokens),
  };
}

/**
 * One line of a Claude Code transcript. An assistant message is written once per content block
 * with the same key, and a streamed one grows from its first figures to its last, so a reader
 * keeps the largest figure seen for each key (`mergeRecord`). An advisor's calls ran on another
 * model at its own rates and are listed only under `iterations`, so each is its own record.
 */
export function parseClaudeLine(line: unknown): UsageRecord[] {
  const record = object(line);
  if (record?.type !== "assistant") return [];
  const message = object(record.message);
  const usage = object(message?.usage);
  const at = timestamp(record.timestamp);
  if (!message || !usage || at === null) return [];
  const model = text(message.model);
  if (!model || model === SYNTHETIC) return [];
  const id = text(message.id);
  const request = text(record.requestId);
  const key = id || request ? `claude:${id}:${request}` : null;
  const speed: UsageSpeed = usage.speed === "fast" ? "fast" : "standard";
  const session = text(record.sessionId);
  const cost = record.costUSD;
  const records: UsageRecord[] = [
    {
      provider: "claude",
      at,
      model,
      session,
      ...claudeTokens(usage),
      speed,
      reportedCostUsd: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
      key,
    },
  ];
  const iterations = Array.isArray(usage.iterations) ? usage.iterations : [];
  for (const [index, entry] of iterations.entries()) {
    const advisor = object(entry);
    if (advisor?.type !== "advisor_message") continue;
    const advisorModel = text(advisor.model);
    if (!advisorModel || advisorModel === SYNTHETIC) continue;
    records.push({
      provider: "claude",
      at,
      model: advisorModel,
      session,
      ...claudeTokens(advisor),
      speed,
      reportedCostUsd: null,
      key: key === null ? null : `${key}:advisor:${index}`,
    });
  }
  return records;
}

/** Keeps the larger figure of two sightings of one request. */
export function mergeRecord(held: UsageRecord, seen: UsageRecord): UsageRecord {
  return {
    ...held,
    input: Math.max(held.input, seen.input),
    cacheRead: Math.max(held.cacheRead, seen.cacheRead),
    cacheWrite: Math.max(held.cacheWrite, seen.cacheWrite),
    cacheWrite1h: Math.max(held.cacheWrite1h, seen.cacheWrite1h),
    output: Math.max(held.output, seen.output),
    reportedCostUsd: held.reportedCostUsd ?? seen.reportedCostUsd,
  };
}

interface CodexUsage {
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
}

function codexUsage(value: unknown): CodexUsage | null {
  const raw = object(value);
  if (!raw || typeof raw.input_tokens !== "number" || typeof raw.output_tokens !== "number") {
    return null;
  }
  const usage = {
    input: tokens(raw.input_tokens),
    cached: tokens(raw.cached_input_tokens),
    cacheWrite: tokens(raw.cache_write_input_tokens),
    output: tokens(raw.output_tokens),
  };
  return usage.cached + usage.cacheWrite <= usage.input ? usage : null;
}

const CODEX_FIELDS = ["input", "cached", "cacheWrite", "output"] as const;

/** What a Codex rollout's earlier lines say about its later ones. */
export interface CodexState {
  model: string;
  speed: UsageSpeed;
  session: string;
  sawMeta: boolean;
  /** This turn lists its requests one by one, so the running totals are not counted too. */
  ledger: boolean;
  /** The running totals at the last snapshot. */
  totals: CodexUsage | null;
  lastSnapshot: string | null;
  /** A fork begins with its parent's history, copied in one burst; that was counted there. */
  copying: boolean;
  copiedAt: number;
}

export function codexState(): CodexState {
  return {
    model: "",
    speed: "standard",
    session: "",
    sawMeta: false,
    ledger: false,
    totals: null,
    lastSnapshot: null,
    copying: false,
    copiedAt: 0,
  };
}

/** Copied lines are stamped milliseconds apart; a fork's own first request comes seconds later. */
const COPY_GAP_MS = 1000;

function isCopy(state: CodexState, at: number): boolean {
  if (!state.copying) return false;
  if (at - state.copiedAt < COPY_GAP_MS) {
    state.copiedAt = at;
    return true;
  }
  state.copying = false;
  state.lastSnapshot = null;
  return false;
}

function isFork(meta: Json): boolean {
  if (typeof meta.forked_from_id === "string") return true;
  const spawn = object(object(object(meta.source)?.subagent)?.thread_spawn);
  return typeof spawn?.parent_thread_id === "string";
}

function codexSpeed(tier: unknown): UsageSpeed {
  if (tier === "priority" || tier === "fast") return "fast";
  return tier === "ultrafast" ? "ultrafast" : "standard";
}

function codexRecord(
  state: CodexState,
  usage: CodexUsage,
  at: number,
  model: string,
  key: string | null,
): UsageRecord {
  return {
    provider: "codex",
    at,
    model,
    session: state.session,
    // Codex counts cached input inside its input figure.
    input: usage.input - usage.cached - usage.cacheWrite,
    cacheRead: usage.cached,
    cacheWrite: usage.cacheWrite,
    cacheWrite1h: 0,
    // Reasoning is part of the output figure.
    output: usage.output,
    speed: state.speed,
    reportedCostUsd: null,
    key,
  };
}

/**
 * One line of a Codex rollout, read in order with the rollout's state. A request is counted from
 * its own `token_usage_record` when it has a response id (the same id in a forked copy is the
 * same request). Older rollouts only have `token_count` snapshots: there a request is the growth
 * of the running totals since the last snapshot, or the snapshot's own last request when the
 * totals started again.
 */
export function parseCodexLine(line: unknown, state: CodexState): UsageRecord[] {
  const record = object(line);
  const payload = object(record?.payload);
  if (!record || !payload) return [];

  if (record.type === "session_meta") {
    // Only the first one names this session; a fork also carries its ancestors'.
    if (state.sawMeta) return [];
    state.sawMeta = true;
    state.session = text(payload.id) || text(payload.session_id);
    const at = timestamp(record.timestamp);
    if (at !== null && isFork(payload)) {
      state.copying = true;
      state.copiedAt = at;
    }
    return [];
  }
  if (record.type === "turn_context") {
    state.ledger = false;
    if (typeof payload.model === "string") state.model = payload.model;
    return [];
  }
  if (payload.type === "thread_settings_applied") {
    state.speed = codexSpeed(object(payload.thread_settings)?.service_tier);
    return [];
  }

  const at = timestamp(record.timestamp);
  if (record.type === "token_usage_record") {
    const usage = codexUsage(payload.usage);
    const model = text(payload.model) || state.model;
    const response = text(payload.response_id);
    if (at === null || !usage || !model || !response) return [];
    state.ledger = true;
    if (isCopy(state, at)) return [];
    return [codexRecord(state, usage, at, model, `codex:${response}`)];
  }

  if (payload.type !== "token_count") return [];
  const info = object(payload.info);
  if (!info || at === null || !state.model) return [];
  const last = codexUsage(info.last_token_usage);
  const totals = codexUsage(info.total_token_usage);
  const previous = state.totals;
  if (totals) state.totals = totals;
  const snapshot = last ? JSON.stringify(last) : null;
  if (isCopy(state, at) || state.ledger) {
    state.lastSnapshot = snapshot;
    return [];
  }
  // A snapshot with no request in it reports the context's size, as after a compaction.
  if (!last || last.input + last.output === 0) {
    state.lastSnapshot = null;
    return [];
  }
  let used = last;
  if (totals && previous) {
    const grown: CodexUsage = { input: 0, cached: 0, cacheWrite: 0, output: 0 };
    for (const field of CODEX_FIELDS) grown[field] = totals[field] - previous[field];
    const restarted = CODEX_FIELDS.some((field) => grown[field] < 0);
    if (!restarted) {
      if (grown.input + grown.output === 0) return [];
      // Totals that grew by less cached input than fits are not this reader's to explain.
      used = grown.cached + grown.cacheWrite <= grown.input ? grown : last;
    }
  } else if (!totals && snapshot === state.lastSnapshot) {
    return [];
  }
  state.lastSnapshot = snapshot;
  return [codexRecord(state, used, at, state.model, null)];
}
