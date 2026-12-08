import type { UsageRecord, UsageSpeed } from "./records.ts";

/**
 * Prices a request at a model's published API rates (decision 229). The rates are read from
 * LiteLLM's public table of model prices, in its own field names.
 */
interface TokenRates {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Cache writes kept for an hour; the five-minute rate when none is published. */
  cacheWrite1h: number;
}

interface SpeedRates extends TokenRates {
  fast: TokenRates | null;
  ultrafast: TokenRates | null;
}

interface ModelRate extends SpeedRates {
  /** A request whose prompt is longer than a tier's threshold is billed at that tier; longest first. */
  tiers: readonly { above: number; rate: SpeedRates }[];
}

export type RateTable = ReadonlyMap<string, ModelRate>;

type Entry = Readonly<Record<string, unknown>>;

const finite = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

/**
 * A variant's rates (`suffix` names it). A cache rate the variant does not publish keeps the
 * standard rate's proportion to input; with no standard to go by, it is the input rate.
 */
function tokenRates(
  entry: Entry,
  suffix: string,
  standard?: TokenRates,
  outputFallback?: number,
): TokenRates | null {
  const input = finite(entry[`input_cost_per_token${suffix}`]);
  const output = finite(entry[`output_cost_per_token${suffix}`]) ?? outputFallback ?? null;
  if (input === null || output === null) return null;
  const cache = (name: string, field: keyof TokenRates, fallback = input) =>
    finite(entry[`${name}${suffix}`]) ??
    (standard !== undefined && standard.input > 0
      ? (standard[field] / standard.input) * input
      : fallback);
  const cacheWrite = cache("cache_creation_input_token_cost", "cacheWrite");
  return {
    input,
    output,
    cacheRead: cache("cache_read_input_token_cost", "cacheRead"),
    cacheWrite,
    cacheWrite1h: cache("cache_creation_input_token_cost_above_1hr", "cacheWrite1h", cacheWrite),
  };
}

function scaled(rates: TokenRates, by: number): TokenRates {
  return {
    input: rates.input * by,
    output: rates.output * by,
    cacheRead: rates.cacheRead * by,
    cacheWrite: rates.cacheWrite * by,
    cacheWrite1h: rates.cacheWrite1h * by,
  };
}

function speedRates(entry: Entry, standard: TokenRates, suffix = ""): SpeedRates {
  const specific = entry.provider_specific_entry;
  const multiple =
    typeof specific === "object" && specific !== null
      ? finite((specific as Record<string, unknown>).fast)
      : null;
  return {
    ...standard,
    fast:
      multiple !== null && multiple > 0
        ? scaled(standard, multiple)
        : tokenRates(entry, `${suffix}_priority`, standard),
    ultrafast: tokenRates(entry, `${suffix}_ultrafast`, standard),
  };
}

const TIER_KEY = /^input_cost_per_token_above_(\d{1,7})k_tokens(?:_priority|_ultrafast)?$/;

function tiers(entry: Entry, base: TokenRates): ModelRate["tiers"] {
  const thresholds = new Set<string>();
  for (const key of Object.keys(entry)) {
    const match = TIER_KEY.exec(key);
    if (match?.[1]) thresholds.add(match[1]);
  }
  return [...thresholds]
    .map((threshold) => {
      const suffix = `_above_${threshold}k_tokens`;
      const standard = tokenRates(entry, suffix, base, base.output) ?? base;
      return { above: Number(threshold) * 1000, rate: speedRates(entry, standard, suffix) };
    })
    .sort((a, b) => b.above - a.above);
}

/** The model makers' own APIs: for a bare model name their price wins over a reseller's. */
const FIRST_PARTY = new Set([
  "anthropic",
  "deepseek",
  "gemini",
  "meta",
  "mistral",
  "openai",
  "xai",
]);

const sameRates = (a: ModelRate, b: ModelRate) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Reads LiteLLM's table. A model without both an input and an output rate is left out rather
 * than priced too low. A name written as `provider/model` also prices the bare model name, when
 * the table has no entry of that name and the providers that list it agree (the maker's own
 * entry decides when there is one).
 */
export function parseRateTable(document: unknown): RateTable {
  const table = new Map<string, ModelRate>();
  if (typeof document !== "object" || document === null) return table;
  for (const [name, raw] of Object.entries(document as Record<string, unknown>)) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as Entry;
    const standard = tokenRates(entry, "");
    const key = name.trim().toLowerCase();
    if (standard === null || !key) continue;
    table.set(key, { ...speedRates(entry, standard), tiers: tiers(entry, standard) });
  }
  const aliases = new Map<string, { rate: ModelRate | null; firstParty: boolean }>();
  for (const [key, rate] of table) {
    const slash = key.lastIndexOf("/");
    // Only Bedrock's base id is the bare model; its regional ids carry a markup.
    const alias =
      slash === -1 ? (key.startsWith("anthropic.") ? key.slice(10) : key) : key.slice(slash + 1);
    if (!alias || alias === key || table.has(alias)) continue;
    const firstParty = slash !== -1 && FIRST_PARTY.has(key.slice(0, key.indexOf("/")));
    const held = aliases.get(alias);
    if (!held || (firstParty && !held.firstParty)) aliases.set(alias, { rate, firstParty });
    else if (held.rate && firstParty === held.firstParty && !sameRates(held.rate, rate)) {
      aliases.set(alias, { rate: null, firstParty });
    }
  }
  for (const [alias, { rate }] of aliases) if (rate) table.set(alias, rate);
  return table;
}

/** A placeholder that was never billed, or a family name that could be any generation of it. */
const UNPRICEABLE = new Set(["<synthetic>", "synthetic", "opus", "sonnet", "haiku", "fable"]);

function lookup(table: RateTable, model: string): ModelRate | null {
  // Claude's bracketed context variants ("…[1m]") are listed under the plain name.
  const key = model.trim().toLowerCase().split("[")[0] ?? "";
  const bare = key.slice(key.lastIndexOf("/") + 1);
  if (!bare || UNPRICEABLE.has(bare)) return null;
  return table.get(key) ?? null;
}

function ratesFor(rate: ModelRate, speed: UsageSpeed, record: UsageRecord): TokenRates {
  const prompt = record.input + record.cacheRead + record.cacheWrite;
  const tier = rate.tiers.find((t) => prompt > t.above)?.rate;
  if (speed === "standard") return tier ?? rate;
  return tier?.[speed] ?? rate[speed] ?? tier ?? rate;
}

export interface PricedUsage {
  costUsd: number;
  /** The cost by kind of token; null when only a total is known. */
  parts: { input: number; cacheRead: number; cacheWrite: number; output: number } | null;
  /** What reading from the cache saved against sending that input again. */
  savingsUsd: number;
}

/**
 * A request's cost: at the table's rates, or the cost the agent reported when it gave one (then
 * the rates only say how that cost divides). Null when neither is known.
 */
export function priceUsage(table: RateTable, record: UsageRecord): PricedUsage | null {
  const reported = record.reportedCostUsd;
  const rate = lookup(table, record.model);
  if (!rate) return reported === null ? null : { costUsd: reported, parts: null, savingsUsd: 0 };
  const rates = ratesFor(rate, record.speed, record);
  const oneHour = Math.min(record.cacheWrite1h, record.cacheWrite);
  const list = {
    input: record.input * rates.input,
    cacheRead: record.cacheRead * rates.cacheRead,
    cacheWrite: (record.cacheWrite - oneHour) * rates.cacheWrite + oneHour * rates.cacheWrite1h,
    output: record.output * rates.output,
  };
  const listCost = list.input + list.cacheRead + list.cacheWrite + list.output;
  const savingsUsd = record.cacheRead * (rates.input - rates.cacheRead);
  if (reported === null) return { costUsd: listCost, parts: list, savingsUsd };
  if (listCost <= 0) return { costUsd: reported, parts: null, savingsUsd };
  const scale = reported / listCost;
  return {
    costUsd: reported,
    parts: {
      input: list.input * scale,
      cacheRead: list.cacheRead * scale,
      cacheWrite: list.cacheWrite * scale,
      output: list.output * scale,
    },
    savingsUsd,
  };
}
