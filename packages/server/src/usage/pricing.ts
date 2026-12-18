import type { UsageRecord, UsageSpeed } from "./records.ts";

/**
 * Prices a request at a model's published API rates (decision 229), read from LiteLLM's public
 * table of model prices.
 *
 * A model's prices are a set of sheets, one per speed and prompt size: the sheet for a speed
 * "from" a size applies to requests whose prompt is longer than that size (0 is every request).
 * A request takes the sheet of its own speed at the largest size its prompt passes, falling back
 * to its speed's basic sheet, then to the standard sheets.
 */

/** Dollars per token for each kind of token. */
interface Sheet {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Cache writes kept for an hour; the five-minute rate when none is published. */
  cacheWrite1h: number;
}

type Kind = keyof Sheet;
type CacheKind = Exclude<Kind, "input" | "output">;

interface ModelPrices {
  /** Keyed `${speed}@${from}`; `standard@0` is always there. */
  sheets: ReadonlyMap<string, Sheet>;
  /** The prompt sizes with sheets of their own, largest first. */
  steps: readonly number[];
  /** Equal for two models priced exactly alike. */
  fingerprint: string;
}

/** Model name (lower case) → its prices. */
export type PriceBook = ReadonlyMap<string, ModelPrices>;

/** LiteLLM's field for each kind; a variant appends its suffix (`_priority`, `_above_200k_tokens`…). */
const FIELD: Record<Kind, string> = {
  input: "input_cost_per_token",
  output: "output_cost_per_token",
  cacheRead: "cache_read_input_token_cost",
  cacheWrite: "cache_creation_input_token_cost",
  cacheWrite1h: "cache_creation_input_token_cost_above_1hr",
};
const CACHE_KINDS: readonly CacheKind[] = ["cacheRead", "cacheWrite", "cacheWrite1h"];
const SPEED_SUFFIX: Record<Exclude<UsageSpeed, "standard">, string> = {
  fast: "_priority",
  ultrafast: "_ultrafast",
};

const sheetKey = (speed: UsageSpeed, from: number) => `${speed}@${from}`;

function amount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * The sheet a variant of an entry publishes, or null without both an input and an output rate.
 * A cache rate it leaves out follows `like`, the sheet it varies (same share of the input rate);
 * with nothing to follow, the input rate (the five-minute write rate for hour-long writes).
 */
function readSheet(
  entry: Record<string, unknown>,
  variant: string,
  like?: Sheet,
  output?: number,
): Sheet | null {
  const published = (kind: Kind) => amount(entry[FIELD[kind] + variant]);
  const input = published("input");
  const out = published("output") ?? output ?? null;
  if (input === null || out === null) return null;
  const sheet: Sheet = { input, output: out, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0 };
  for (const kind of CACHE_KINDS) {
    const own = published(kind);
    if (own !== null) sheet[kind] = own;
    else if (like && like.input > 0) sheet[kind] = (like[kind] / like.input) * input;
    else sheet[kind] = kind === "cacheWrite1h" ? sheet.cacheWrite : input;
  }
  return sheet;
}

function times(sheet: Sheet, factor: number): Sheet {
  const scaled = { ...sheet };
  for (const kind of Object.keys(FIELD) as Kind[]) scaled[kind] = sheet[kind] * factor;
  return scaled;
}

/** Anthropic lists fast mode as a multiple of the normal price rather than as rates. */
function fastFactor(entry: Record<string, unknown>): number | null {
  const specific = entry.provider_specific_entry;
  if (typeof specific !== "object" || specific === null) return null;
  const factor = amount((specific as Record<string, unknown>).fast);
  return factor !== null && factor > 0 ? factor : null;
}

/** The prompt sizes an entry prices apart, in thousands as LiteLLM writes them (`_above_200k_tokens`). */
function stepNames(entry: Record<string, unknown>): Set<string> {
  const prefix = `${FIELD.input}_above_`;
  const names = new Set<string>();
  for (const field of Object.keys(entry)) {
    if (!field.startsWith(prefix)) continue;
    const size = /^(\d{1,7})k_tokens(?:_priority|_ultrafast)?$/.exec(field.slice(prefix.length));
    if (size?.[1]) names.add(size[1]);
  }
  return names;
}

function readModel(entry: Record<string, unknown>): ModelPrices | null {
  const base = readSheet(entry, "");
  if (base === null) return null;
  const sheets = new Map<string, Sheet>();
  const factor = fastFactor(entry);
  const addSpeeds = (from: number, standard: Sheet, suffix: string) => {
    sheets.set(sheetKey("standard", from), standard);
    const fast =
      factor === null
        ? readSheet(entry, suffix + SPEED_SUFFIX.fast, standard)
        : times(standard, factor);
    if (fast) sheets.set(sheetKey("fast", from), fast);
    const ultrafast = readSheet(entry, suffix + SPEED_SUFFIX.ultrafast, standard);
    if (ultrafast) sheets.set(sheetKey("ultrafast", from), ultrafast);
  };
  addSpeeds(0, base, "");
  const steps: number[] = [];
  for (const name of stepNames(entry)) {
    const from = Number(name) * 1000;
    if (steps.includes(from)) continue;
    steps.push(from);
    const suffix = `_above_${name}k_tokens`;
    // A size that only lists a fast rate keeps the basic standard sheet.
    addSpeeds(from, readSheet(entry, suffix, base, base.output) ?? base, suffix);
  }
  steps.sort((a, b) => b - a);
  const fingerprint = JSON.stringify([...sheets].sort(([a], [b]) => (a < b ? -1 : 1)));
  return { sheets, steps, fingerprint };
}

/** LiteLLM's prefixes for the model makers' own APIs, whose price wins for a bare model name. */
const MAKERS = new Set(["anthropic", "openai", "gemini", "xai", "deepseek", "mistral", "meta"]);

/**
 * The bare model name a listed name also prices, and whether the listing is the maker's own:
 * `provider/model` gives `model`, and Bedrock's `anthropic.<model>` (but not its regional ids,
 * which carry a markup) gives `<model>`.
 */
function bareName(name: string): { bare: string; maker: boolean } | null {
  const slash = name.lastIndexOf("/");
  if (slash !== -1) {
    const provider = name.slice(0, name.indexOf("/"));
    return { bare: name.slice(slash + 1), maker: MAKERS.has(provider) };
  }
  if (name.startsWith("anthropic.")) return { bare: name.slice("anthropic.".length), maker: false };
  return null;
}

/**
 * Reads LiteLLM's table. A model without both an input and an output rate is left out rather
 * than priced too low. A bare model name the table does not list is priced by the listings that
 * name it under a provider: the makers' own when there are any, otherwise the others, and only
 * when those agree.
 */
export function readPriceBook(document: unknown): PriceBook {
  const book = new Map<string, ModelPrices>();
  if (typeof document !== "object" || document === null) return book;
  for (const [listed, entry] of Object.entries(document as Record<string, unknown>)) {
    if (typeof entry !== "object" || entry === null) continue;
    const name = listed.trim().toLowerCase();
    const prices = name ? readModel(entry as Record<string, unknown>) : null;
    if (prices) book.set(name, prices);
  }
  const listings = new Map<string, { makers: ModelPrices[]; others: ModelPrices[] }>();
  for (const [name, prices] of book) {
    const alias = bareName(name);
    if (!alias?.bare || alias.bare === name || book.has(alias.bare)) continue;
    const found = listings.get(alias.bare) ?? { makers: [], others: [] };
    listings.set(alias.bare, found);
    (alias.maker ? found.makers : found.others).push(prices);
  }
  for (const [bare, { makers, others }] of listings) {
    const candidates = makers.length > 0 ? makers : others;
    const [first] = candidates;
    if (first && candidates.every((c) => c.fingerprint === first.fingerprint)) {
      book.set(bare, first);
    }
  }
  return book;
}

/** A placeholder that was never billed, or a family name that could be any generation of it. */
const UNPRICEABLE = new Set(["<synthetic>", "synthetic", "opus", "sonnet", "haiku", "fable"]);

function pricesOf(book: PriceBook, model: string): ModelPrices | null {
  // Claude's bracketed context variants ("…[1m]") are listed under the plain name.
  const name = model.trim().toLowerCase().replace(/\[.*$/, "");
  const bare = name.slice(name.lastIndexOf("/") + 1);
  if (!bare || UNPRICEABLE.has(bare)) return null;
  return book.get(name) ?? null;
}

function sheetFor(prices: ModelPrices, record: UsageRecord): Sheet {
  const prompt = record.input + record.cacheRead + record.cacheWrite;
  const from = prices.steps.find((step) => prompt > step) ?? 0;
  const order: [UsageSpeed, number][] = [
    [record.speed, from],
    [record.speed, 0],
    ["standard", from],
    ["standard", 0],
  ];
  for (const [speed, size] of order) {
    const sheet = prices.sheets.get(sheetKey(speed, size));
    if (sheet) return sheet;
  }
  throw new Error("a model's prices always have a standard sheet");
}

export interface PricedUsage {
  costUsd: number;
  /** The cost by kind of token; null when only a total is known. */
  parts: { input: number; cacheRead: number; cacheWrite: number; output: number } | null;
  /** What reading from the cache saved against sending that input again. */
  savingsUsd: number;
}

/**
 * A request's cost: at the book's prices, or the cost the agent reported when it gave one (then
 * the prices only say how that cost divides). Null when neither is known.
 */
export function priceUsage(book: PriceBook, record: UsageRecord): PricedUsage | null {
  const reported = record.reportedCostUsd;
  const prices = pricesOf(book, record.model);
  if (!prices) return reported === null ? null : { costUsd: reported, parts: null, savingsUsd: 0 };
  const sheet = sheetFor(prices, record);
  const hourLong = Math.min(record.cacheWrite1h, record.cacheWrite);
  const parts = {
    input: record.input * sheet.input,
    cacheRead: record.cacheRead * sheet.cacheRead,
    cacheWrite: (record.cacheWrite - hourLong) * sheet.cacheWrite + hourLong * sheet.cacheWrite1h,
    output: record.output * sheet.output,
  };
  const savingsUsd = record.cacheRead * (sheet.input - sheet.cacheRead);
  const atPrices = parts.input + parts.cacheRead + parts.cacheWrite + parts.output;
  if (reported === null) return { costUsd: atPrices, parts, savingsUsd };
  if (atPrices <= 0) return { costUsd: reported, parts: null, savingsUsd };
  const share = reported / atPrices;
  return {
    costUsd: reported,
    parts: {
      input: parts.input * share,
      cacheRead: parts.cacheRead * share,
      cacheWrite: parts.cacheWrite * share,
      output: parts.output * share,
    },
    savingsUsd,
  };
}
