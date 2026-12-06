import { execFile } from "node:child_process";

const MARK = "__CODEFORGE_PATH__";

export interface ShellPathDeps {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Runs the login shell; resolves its stdout, or null on failure or timeout. */
  run(shell: string, args: readonly string[], timeoutMs: number): Promise<string | null>;
  readCache(): string | null;
  writeCache(path: string): void;
}

/** The app's own entries first, then the shell's ones it lacks: nothing the app had is lost. */
function merge(found: string, current: string | undefined): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of [...found.split(":"), ...(current ?? "").split(":")]) {
    if (!entry || seen.has(entry)) continue;
    seen.add(entry);
    out.push(entry);
  }
  return out.join(":");
}

/**
 * Apps started from a GUI do not inherit the user's shell PATH, so provider CLIs look missing
 * (11, process traps). Asks the login shell once, with a timeout, and caches the answer. A failed
 * probe falls back to the cache and never overwrites it; "not found" is never cached. Windows
 * GUI apps already get the user's PATH, so it is left alone there.
 */
export async function resolveShellPath(deps: ShellPathDeps): Promise<string | undefined> {
  const current = deps.env.PATH;
  if (deps.platform === "win32") return current;
  const shell = deps.env.SHELL || (deps.platform === "darwin" ? "/bin/zsh" : "/bin/bash");
  const out = await deps.run(shell, ["-ilc", `printf '${MARK}%s${MARK}' "$PATH"`], 5000);
  const found = out?.split(MARK)[1]?.trim();
  if (found?.includes("/")) {
    deps.writeCache(found);
    return merge(found, current);
  }
  const cached = deps.readCache();
  return cached ? merge(cached, current) : current;
}

/** Runs a command with a timeout; null when it fails, so callers fall back. */
export function runWithTimeout(
  file: string,
  args: readonly string[],
  timeoutMs: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(file, [...args], { timeout: timeoutMs, windowsHide: true }, (error, stdout) =>
      resolve(error ? null : stdout),
    );
  });
}
