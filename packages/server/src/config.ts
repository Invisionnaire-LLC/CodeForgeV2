import { parseArgs } from "node:util";
import { defaultEnvironmentSettings, LogLevel } from "@codeforge/contracts";
import { err, ok, type Result } from "@codeforge/shared";
import { z } from "zod";
import type { BuildKind } from "./buildInfo.ts";
import { type Env, type ResolvedDataDir, resolveDataDirectory } from "./dataDir.ts";

/**
 * Bootstrap configuration: what the server needs before it can open its database.
 * Precedence is flag > environment variable > default. Environment settings stored in the
 * database (06) layer on top of these once it is open.
 */
export interface ServerConfig {
  buildKind: BuildKind;
  dataDir: ResolvedDataDir;
  host: string;
  port: number;
  logLevel: LogLevel;
  /** Print one `CODEFORGE_READY {url, token}` line when ready (the desktop shell reads it). */
  readyJson: boolean;
  /** Exit when stdin closes, so the server never outlives the shell that started it (11). */
  exitWithParent: boolean;
  /** The user accepted listening beyond loopback without TLS (08). */
  allowLan: boolean;
  /** HTTPS/WSS with the user's own certificate and key (08, transport security). */
  tls: { certPath: string; keyPath: string } | undefined;
  /** The built web client to serve; the checkout's `packages/web/dist` when absent. */
  webDir: string | undefined;
}

export interface ConfigInputs {
  argv: readonly string[];
  env: Env;
  platform: NodeJS.Platform;
  homeDir: string;
  buildKind: BuildKind;
}

export type ConfigError = { kind: "invalid-arguments"; message: string };

const Port = z.coerce.number().int().min(0).max(65535);

export function loadServerConfig(inputs: ConfigInputs): Result<ServerConfig, ConfigError> {
  let values: {
    "data-dir"?: string | undefined;
    host?: string | undefined;
    port?: string | undefined;
    "log-level"?: string | undefined;
    "ready-json"?: boolean | undefined;
    "exit-with-parent"?: boolean | undefined;
    "allow-lan"?: boolean | undefined;
    "web-dir"?: string | undefined;
    "tls-cert"?: string | undefined;
    "tls-key"?: string | undefined;
  };
  try {
    values = parseArgs({
      args: [...inputs.argv],
      options: {
        "data-dir": { type: "string" },
        host: { type: "string" },
        port: { type: "string" },
        "log-level": { type: "string" },
        "ready-json": { type: "boolean" },
        "exit-with-parent": { type: "boolean" },
        "allow-lan": { type: "boolean" },
        "web-dir": { type: "string" },
        "tls-cert": { type: "string" },
        "tls-key": { type: "string" },
      },
      strict: true,
      allowPositionals: false,
    }).values;
  } catch (cause) {
    return err({ kind: "invalid-arguments", message: (cause as Error).message });
  }

  const portRaw = values.port ?? inputs.env.CODEFORGE_PORT;
  const port = portRaw === undefined ? ok(defaultEnvironmentSettings.port) : parse(Port, portRaw);
  if (!port.ok) return err({ kind: "invalid-arguments", message: `invalid port: ${portRaw}` });

  const levelRaw = values["log-level"] ?? inputs.env.CODEFORGE_LOG_LEVEL;
  const logLevel =
    levelRaw === undefined ? ok(defaultEnvironmentSettings.logLevel) : parse(LogLevel, levelRaw);
  if (!logLevel.ok) {
    return err({
      kind: "invalid-arguments",
      message: `invalid log level: ${levelRaw} (expected one of ${LogLevel.options.join(", ")})`,
    });
  }

  const certPath = values["tls-cert"] ?? inputs.env.CODEFORGE_TLS_CERT;
  const keyPath = values["tls-key"] ?? inputs.env.CODEFORGE_TLS_KEY;
  if ((certPath === undefined) !== (keyPath === undefined)) {
    return err({
      kind: "invalid-arguments",
      message: "TLS needs both a certificate (--tls-cert) and its key (--tls-key)",
    });
  }

  return ok({
    buildKind: inputs.buildKind,
    dataDir: resolveDataDirectory({
      env: inputs.env,
      platform: inputs.platform,
      homeDir: inputs.homeDir,
      buildKind: inputs.buildKind,
      flag: values["data-dir"],
    }),
    host: values.host ?? inputs.env.CODEFORGE_HOST ?? defaultEnvironmentSettings.bindAddress,
    port: port.value,
    logLevel: logLevel.value,
    readyJson: values["ready-json"] === true,
    exitWithParent: values["exit-with-parent"] === true,
    allowLan: values["allow-lan"] === true || inputs.env.CODEFORGE_ALLOW_LAN === "1",
    webDir: values["web-dir"],
    tls: certPath && keyPath ? { certPath, keyPath } : undefined,
  });
}

function parse<T>(schema: z.core.$ZodType<T>, raw: unknown): Result<T, z.ZodError> {
  const result = z.safeParse(schema, raw);
  return result.success ? ok(result.data) : err(result.error);
}
