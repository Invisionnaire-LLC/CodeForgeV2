import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { err, ok, type Result } from "@codeforge/shared";
import { z } from "zod";
import type { BuildKind } from "./buildInfo.ts";

export type Env = Readonly<Record<string, string | undefined>>;

export interface DataDirInputs {
  env: Env;
  platform: NodeJS.Platform;
  homeDir: string;
  buildKind: BuildKind;
  /** From the `--data-dir` flag; wins over everything else. */
  flag?: string | undefined;
}

export interface ResolvedDataDir {
  path: string;
  source: "flag" | "env" | "default";
}

function pathFor(platform: NodeJS.Platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Pure: decides where the data directory is without touching the disk. */
export function resolveDataDirectory(inputs: DataDirInputs): ResolvedDataDir {
  const p = pathFor(inputs.platform);
  if (inputs.flag) return { path: p.resolve(inputs.flag), source: "flag" };
  const fromEnv = inputs.env.CODEFORGE_HOME;
  if (fromEnv) return { path: p.resolve(fromEnv), source: "env" };

  const dev = inputs.buildKind === "dev";
  switch (inputs.platform) {
    case "win32": {
      const base = inputs.env.LOCALAPPDATA || p.join(inputs.homeDir, "AppData", "Local");
      return { path: p.join(base, dev ? "CodeForge-dev" : "CodeForge"), source: "default" };
    }
    case "darwin":
      return {
        path: p.join(
          inputs.homeDir,
          "Library",
          "Application Support",
          dev ? "CodeForge-dev" : "CodeForge",
        ),
        source: "default",
      };
    default: {
      const base = inputs.env.XDG_DATA_HOME || p.join(inputs.homeDir, ".local", "share");
      return { path: p.join(base, dev ? "codeforge-dev" : "codeforge"), source: "default" };
    }
  }
}

export const DATA_DIR_MARKER = "codeforge-home.json";

const Marker = z.object({
  format: z.literal(1),
  buildKind: z.enum(["dev", "installed"]),
  createdAt: z.number().int().nonnegative(),
});

export type DataDirError =
  | { kind: "build-kind-mismatch"; dir: string; expected: BuildKind; found: BuildKind }
  | { kind: "marker-unreadable"; dir: string; detail: string }
  | { kind: "not-writable"; dir: string; detail: string };

/**
 * Creates the directory and claims it for this build kind. A dev build and an installed build
 * never share a data directory, so development never touches real data.
 */
export async function ensureDataDirectory(
  dir: string,
  kind: BuildKind,
  now: number,
): Promise<Result<{ created: boolean }, DataDirError>> {
  const markerPath = path.join(dir, DATA_DIR_MARKER);
  try {
    await mkdir(dir, { recursive: true });
  } catch (cause) {
    return err({ kind: "not-writable", dir, detail: String(cause) });
  }

  const marker: z.infer<typeof Marker> = { format: 1, buildKind: kind, createdAt: now };
  try {
    await writeFile(markerPath, `${JSON.stringify(marker, null, 2)}\n`, { flag: "wx" });
    return ok({ created: true });
  } catch (cause) {
    if (!isErrnoException(cause) || cause.code !== "EEXIST") {
      return err({ kind: "not-writable", dir, detail: String(cause) });
    }
  }

  let existing: z.infer<typeof Marker>;
  try {
    existing = Marker.parse(JSON.parse(await readFile(markerPath, "utf8")));
  } catch (cause) {
    return err({ kind: "marker-unreadable", dir, detail: String(cause) });
  }
  if (existing.buildKind !== kind) {
    return err({ kind: "build-kind-mismatch", dir, expected: kind, found: existing.buildKind });
  }
  return ok({ created: false });
}

function isErrnoException(value: unknown): value is NodeJS.ErrnoException {
  return value instanceof Error && "code" in value;
}

export function describeDataDirError(error: DataDirError): string {
  switch (error.kind) {
    case "build-kind-mismatch":
      return `The data directory ${error.dir} belongs to a ${error.found} build; this is a ${error.expected} build. Use a different directory (--data-dir or CODEFORGE_HOME).`;
    case "marker-unreadable":
      return `The data directory ${error.dir} has an unreadable ${DATA_DIR_MARKER}: ${error.detail}`;
    case "not-writable":
      return `Cannot write to the data directory ${error.dir}: ${error.detail}`;
  }
}
