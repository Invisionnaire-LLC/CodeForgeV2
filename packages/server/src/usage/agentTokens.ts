import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { mergeRecord, parseClaudeLine, type UsageRecord } from "./records.ts";

/** A longer transcript keeps the count made while the subagent ran. */
const LARGEST = 32 * 1024 * 1024;
/** The CLI says a subagent ended a moment before the last of its transcript is on disk. */
const WAIT_MS = 600;
const EVERY_MS = 40;

const inputOf = (record: UsageRecord) => record.input + record.cacheRead + record.cacheWrite;

async function requestsIn(transcript: string): Promise<UsageRecord[] | null> {
  let text: string;
  try {
    const file = await stat(transcript);
    if (!file.isFile() || file.size > LARGEST) return null;
    text = await readFile(transcript, "utf8");
  } catch {
    return null;
  }
  const requests = new Map<string, UsageRecord>();
  for (const [index, line] of text.split("\n").entries()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      // Blank, or still being written.
      continue;
    }
    for (const record of parseClaudeLine(parsed)) {
      const key = record.key ?? `line:${index}`;
      const held = requests.get(key);
      requests.set(key, held ? mergeRecord(held, record) : record);
    }
  }
  return [...requests.values()];
}

/**
 * What a Claude subagent spent in all, from the transcript the CLI names when it ends: its
 * messages carry only a placeholder for their output (decision 333). `last` is its last request's
 * input and output together, as the CLI gives them at the end: the transcript is read again,
 * briefly, until it has that request. Null when there is nothing to read.
 */
export async function agentTokens(
  transcript: string,
  last?: number,
): Promise<{ input: number; cached: number; output: number } | null> {
  if (!path.isAbsolute(transcript)) return null;
  const until = Date.now() + WAIT_MS;
  let requests = await requestsIn(transcript);
  const whole = () => {
    const end = requests?.at(-1);
    return last === undefined || (end !== undefined && inputOf(end) + end.output === last);
  };
  while (requests && !whole() && Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
    requests = await requestsIn(transcript);
  }
  if (!requests || requests.length === 0) return null;
  const total = { input: 0, cached: 0, output: 0 };
  for (const record of requests) {
    total.input += inputOf(record);
    total.cached += record.cacheRead;
    total.output += record.output;
  }
  return total;
}
