import { readFile, rename, stat, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { parseRateTable, type RateTable } from "./pricing.ts";

/** LiteLLM's public table of model prices (decision 229). */
export const PRICES_URL =
  "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";

const DAY = 86_400_000;
/** After a fetch that failed, how long before the next try. */
const RETRY_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
/** With a usable copy, let a slow daily update finish in the background. */
const REFRESH_WAIT_MS = 250;
/** Reject an unexpectedly large price table. */
const MAX_BYTES = 16 * 1024 * 1024;

export interface PriceSource {
  /** The newest table at hand; an empty one when none could ever be fetched. */
  table(): Promise<RateTable>;
}

/**
 * Model prices, fetched at most once a day and kept in `file`, so the Usage window still prices
 * what it shows when the machine is offline. The request sends nothing about the user, and the
 * answer is only read for numbers: a wrong table can misstate an estimate and nothing else.
 */
export function createPriceSource(options: {
  file: string;
  now(): number;
  fetch?: typeof fetch;
  onError?: (error: unknown) => void;
}): PriceSource {
  const get = options.fetch ?? fetch;
  let held: { table: RateTable; at: number } | null = null;
  let triedAt = Number.NEGATIVE_INFINITY;
  let pending: Promise<RateTable> | null = null;

  const fromDisk = async (): Promise<{ table: RateTable; at: number } | null> => {
    try {
      const [text, info] = await Promise.all([readFile(options.file, "utf8"), stat(options.file)]);
      const table = parseRateTable(JSON.parse(text));
      return table.size ? { table, at: info.mtimeMs } : null;
    } catch {
      return null;
    }
  };

  const fromNetwork = async (): Promise<RateTable> => {
    const response = await get(PRICES_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Model prices: HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("Model prices: the answer is too large");
    const table = parseRateTable(JSON.parse(text));
    if (table.size === 0) throw new Error("Model prices: the answer lists no prices");
    const partial = `${options.file}.part`;
    await writeFile(partial, text);
    await rename(partial, options.file);
    return table;
  };

  const refresh = async (now: number) => {
    triedAt = now;
    try {
      held = { table: await fromNetwork(), at: now };
    } catch (error) {
      options.onError?.(error);
    }
  };

  const load = async (): Promise<RateTable> => {
    const now = options.now();
    held ??= await fromDisk();
    if (held && now - held.at < DAY) return held.table;
    if (now - triedAt >= RETRY_MS) {
      if (!held) await refresh(now);
      else await Promise.race([refresh(now), delay(REFRESH_WAIT_MS, undefined, { ref: false })]);
    }
    return held?.table ?? new Map();
  };

  return {
    table: () => {
      pending ??= load().finally(() => {
        pending = null;
      });
      return pending;
    },
  };
}
