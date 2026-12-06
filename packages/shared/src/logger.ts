import type { LogLevel } from "@codeforge/contracts";

export type LogFields = Readonly<Record<string, unknown>>;

/**
 * Structured logger passed to every component. Never log conversation content or secrets at
 * info level or above; keys that look like credentials are redacted by the sink regardless.
 */
export interface Logger {
  debug(message: string, fields?: LogFields): void;
  info(message: string, fields?: LogFields): void;
  warn(message: string, fields?: LogFields): void;
  error(message: string, fields?: LogFields): void;
  /** A logger that adds `fields` (correlation ids such as commandId, threadId) to every record. */
  child(fields: LogFields): Logger;
}

export const logLevelRank: Readonly<Record<LogLevel, number>> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

export const noopLogger: Logger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child: () => noopLogger,
};
