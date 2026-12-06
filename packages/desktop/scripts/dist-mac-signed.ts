/**
 * A signed and notarized macOS build (11): the same package as `dist:mac`, signed with the team's
 * Developer ID and the hardened runtime, then notarized with an App Store Connect API key so it
 * opens without a warning on other Macs.
 *
 * Credentials never live in the repo. The API key comes from APPLE_API_KEY (the .p8 file),
 * APPLE_API_KEY_ID and APPLE_API_ISSUER, or else from ~/.appstoreconnect/asc-account.env
 * (ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID). The signing identity is CODEFORGE_MAC_IDENTITY, by
 * default the Invisionnaire LLC Developer ID certificate in the login keychain.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

const IDENTITY = process.env.CODEFORGE_MAC_IDENTITY ?? "Invisionnaire LLC (W26D33D5D5)";

/** KEY=value lines; comments and blank lines are skipped. */
function readEnvFile(file: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match?.[1]) continue;
    values[match[1]] = (match[2] ?? "").replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

function apiKey(): { APPLE_API_KEY: string; APPLE_API_KEY_ID: string; APPLE_API_ISSUER: string } {
  const env = process.env;
  if (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER) {
    return {
      APPLE_API_KEY: env.APPLE_API_KEY,
      APPLE_API_KEY_ID: env.APPLE_API_KEY_ID,
      APPLE_API_ISSUER: env.APPLE_API_ISSUER,
    };
  }
  const file = path.join(homedir(), ".appstoreconnect", "asc-account.env");
  if (!existsSync(file)) {
    throw new Error(
      "No App Store Connect API key: set APPLE_API_KEY, APPLE_API_KEY_ID and APPLE_API_ISSUER.",
    );
  }
  const asc = readEnvFile(file);
  const keyPath = (asc.ASC_KEY_PATH ?? "").replace(/^~(?=\/)/, homedir());
  const resolved = path.isAbsolute(keyPath) ? keyPath : path.join(path.dirname(file), keyPath);
  if (!asc.ASC_KEY_ID || !asc.ASC_ISSUER_ID || !existsSync(resolved)) {
    throw new Error(`${file} lacks ASC_KEY_ID, ASC_ISSUER_ID or a readable ASC_KEY_PATH.`);
  }
  return {
    APPLE_API_KEY: resolved,
    APPLE_API_KEY_ID: asc.ASC_KEY_ID,
    APPLE_API_ISSUER: asc.ASC_ISSUER_ID,
  };
}

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  const result = spawnSync(command, args, { stdio: "inherit", env, shell: false });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.platform !== "darwin") throw new Error("Signed macOS builds run on a Mac.");
const credentials = apiKey();
run(process.execPath, ["scripts/build.ts", "--release"]);
run(
  "pnpm",
  [
    "exec",
    "electron-builder",
    "--mac",
    "--arm64",
    `-c.mac.identity=${IDENTITY}`,
    "-c.mac.hardenedRuntime=true",
    "-c.mac.notarize=true",
  ],
  { ...process.env, ...credentials, CSC_IDENTITY_AUTO_DISCOVERY: "false" },
);
run(process.execPath, ["scripts/budget.ts"]);
