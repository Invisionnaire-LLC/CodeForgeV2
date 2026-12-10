import { z } from "zod/mini";
import { RuntimeMode } from "./domain.ts";
import { ModelDefault, StartIn } from "./entities.ts";

export const LogLevel = z.enum(["debug", "info", "warn", "error"]);
export type LogLevel = z.infer<typeof LogLevel>;

/**
 * Environment settings (server-owned). Every key has a default so a fresh install and a
 * reset key behave the same. Defaults are starting numbers to measure against (see notes/).
 */
export const EnvironmentSettings = z.object({
  remoteAccessEnabled: z._default(z.boolean(), false),
  bindAddress: z._default(z.string().check(z.minLength(1)), "127.0.0.1"),
  port: z._default(z.int().check(z.gte(0), z.lte(65535)), 4319),
  tlsCertPath: z._default(z.nullable(z.string().check(z.minLength(1))), null),
  tlsKeyPath: z._default(z.nullable(z.string().check(z.minLength(1))), null),
  defaultInstanceId: z._default(z.nullable(z.string()), null),
  /** Folder new worktrees go in, a folder per project; null is beside the project. */
  worktreeBaseDir: z._default(z.nullable(z.string().check(z.minLength(1))), null),
  /** What new threads start with (decision 246); null keeps the provider's default. */
  newThreadModel: z._default(z.nullable(ModelDefault), null),
  /** Taken instead when the default's account is out of usage. */
  fallbackModel: z._default(z.nullable(ModelDefault), null),
  newThreadRuntimeMode: z._default(RuntimeMode, "supervised"),
  newThreadStartIn: z._default(StartIn, "project"),
  titleGeneration: z._default(z.boolean(), true),
  commitMessageGeneration: z._default(z.boolean(), true),
  sessionIdleTimeoutMinutes: z._default(z.int().check(z.positive()), 30),
  jobConcurrencyCap: z._default(z.int().check(z.positive()), 4),
  maxAttachmentBytes: z._default(z.int().check(z.positive()), 20 * 1024 * 1024),
  eventRetentionCount: z._default(z.int().check(z.positive()), 100_000),
  eventRetentionDays: z._default(z.int().check(z.positive()), 14),
  receiptRetentionHours: z._default(z.int().check(z.positive()), 72),
  deletedThreadGraceDays: z._default(z.int().check(z.positive()), 7),
  logLevel: z._default(LogLevel, "info"),
});
export type EnvironmentSettings = z.infer<typeof EnvironmentSettings>;

export const defaultEnvironmentSettings: EnvironmentSettings = EnvironmentSettings.parse({});
