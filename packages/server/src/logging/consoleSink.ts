import type { LogRecord, LogSink } from "./logger.ts";

/** Human-readable output for development; files always get JSON lines. */
export function formatPretty(record: LogRecord): string {
  const time = new Date(record.time).toISOString().slice(11, 23);
  const extras = Object.entries(record.fields)
    .map(([key, value]) => `${key}=${typeof value === "string" ? value : JSON.stringify(value)}`)
    .join(" ");
  return `${time} ${record.level.toUpperCase().padEnd(5)} ${record.msg}${extras ? ` ${extras}` : ""}`;
}

export const consoleSink: LogSink = (record) => {
  const line = formatPretty(record);
  if (record.level === "error" || record.level === "warn") console.error(line);
  else console.log(line);
};
