import type { LogLevel } from "@codeforge/contracts";
import { type Clock, type LogFields, type Logger, logLevelRank } from "@codeforge/shared";
import { redact } from "./redact.ts";

export interface LogRecord {
  time: number;
  level: LogLevel;
  msg: string;
  fields: Record<string, unknown>;
}

export type LogSink = (record: LogRecord) => void;

export interface LoggerOptions {
  level: LogLevel;
  clock: Clock;
  sinks: readonly LogSink[];
}

export function createLogger(options: LoggerOptions, base: LogFields = {}): Logger {
  const threshold = logLevelRank[options.level];

  function emit(level: LogLevel, msg: string, fields?: LogFields) {
    if (logLevelRank[level] < threshold) return;
    const merged = redact({ ...base, ...fields });
    const record: LogRecord = {
      time: options.clock.now(),
      level,
      msg,
      fields: merged as Record<string, unknown>,
    };
    for (const sink of options.sinks) sink(record);
  }

  return {
    debug: (msg, fields) => emit("debug", msg, fields),
    info: (msg, fields) => emit("info", msg, fields),
    warn: (msg, fields) => emit("warn", msg, fields),
    error: (msg, fields) => emit("error", msg, fields),
    child: (fields) => createLogger(options, { ...base, ...fields }),
  };
}

/** One JSON object per line; reserved keys win over fields of the same name. */
export function formatJsonLine(record: LogRecord): string {
  return `${JSON.stringify({
    ...record.fields,
    time: new Date(record.time).toISOString(),
    level: record.level,
    msg: record.msg,
  })}\n`;
}
