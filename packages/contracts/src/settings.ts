import { z } from "zod";
import { RuntimeMode } from "./domain.ts";
import { ModelDefault, StartIn } from "./entities.ts";

export const LogLevel = z.enum(["debug", "info", "warn", "error"]);
export type LogLevel = z.infer<typeof LogLevel>;

/**
 * Environment settings (server-owned). Every key has a default so a fresh install and a
 * reset key behave the same. Defaults are starting numbers to measure against (see notes/).
 */
export const EnvironmentSettings = z.object({
  remoteAccessEnabled: z.boolean().default(false),
  bindAddress: z.string().min(1).default("127.0.0.1"),
  port: z.number().int().min(0).max(65535).default(4319),
  tlsCertPath: z.string().min(1).nullable().default(null),
  tlsKeyPath: z.string().min(1).nullable().default(null),
  defaultInstanceId: z.string().nullable().default(null),
  /** Folder new worktrees go in, a folder per project; null is beside the project. */
  worktreeBaseDir: z.string().min(1).nullable().default(null),
  /** What new threads start with (decision 246); null keeps the provider's default. */
  newThreadModel: ModelDefault.nullable().default(null),
  /** Taken instead when the default's account is out of usage. */
  fallbackModel: ModelDefault.nullable().default(null),
  newThreadRuntimeMode: RuntimeMode.default("supervised"),
  newThreadStartIn: StartIn.default("project"),
  titleGeneration: z.boolean().default(true),
  commitMessageGeneration: z.boolean().default(true),
  sessionIdleTimeoutMinutes: z.number().int().positive().default(30),
  jobConcurrencyCap: z.number().int().positive().default(4),
  maxAttachmentBytes: z
    .number()
    .int()
    .positive()
    .default(20 * 1024 * 1024),
  eventRetentionCount: z.number().int().positive().default(100_000),
  eventRetentionDays: z.number().int().positive().default(14),
  receiptRetentionHours: z.number().int().positive().default(72),
  deletedThreadGraceDays: z.number().int().positive().default(7),
  logLevel: LogLevel.default("info"),
});
export type EnvironmentSettings = z.infer<typeof EnvironmentSettings>;

export const defaultEnvironmentSettings: EnvironmentSettings = EnvironmentSettings.parse({});
