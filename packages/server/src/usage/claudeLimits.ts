import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { InstanceId, InstanceView, UsageLimit } from "@codeforge/contracts";
import type { Scheduler } from "@codeforge/shared";

/** Where claude.ai's own usage page reads an account's usage windows (decision 256). */
export const CLAUDE_USAGE_URL = "https://api.anthropic.com/api/oauth/usage";

/** How often each Claude account's windows are read, and the least time between two reads. */
const EVERY_MS = 5 * 60_000;
const AT_MOST_MS = 60_000;
/** The first read waits for startup to settle. */
const FIRST_MS = 5_000;
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 64 * 1024;

export interface ClaudeToken {
  accessToken: string;
  /** Epoch ms; null when the file does not say. */
  expiresAt: number | null;
}

/**
 * The macOS keychain item Claude Code keeps an account's sign-in in. An account with its own
 * config folder (`CLAUDE_CONFIG_DIR`) has its own item, named with the start of the folder's
 * SHA-256.
 */
export function keychainService(homeDir: string | null): string {
  if (!homeDir) return "Claude Code-credentials";
  return `Claude Code-credentials-${createHash("sha256").update(homeDir).digest("hex").slice(0, 8)}`;
}

/** The access token in Claude Code's credentials JSON, or null. */
export function parseCredentials(text: string): ClaudeToken | null {
  try {
    const oauth = (JSON.parse(text) as { claudeAiOauth?: unknown }).claudeAiOauth;
    if (!oauth || typeof oauth !== "object") return null;
    const { accessToken, expiresAt } = oauth as { accessToken?: unknown; expiresAt?: unknown };
    if (typeof accessToken !== "string" || accessToken.length === 0) return null;
    return { accessToken, expiresAt: typeof expiresAt === "number" ? expiresAt : null };
  } catch {
    return null;
  }
}

/**
 * The windows in the usage answer: `five_hour`, `seven_day` and a model's own weekly one
 * (`seven_day_opus`), each with the share used (0–100) and when it resets. A window the account
 * does not have comes as null and is left out, so the bars follow the account's plan. A model's
 * share of the weekly limit, as claude.ai lists it ("Fable"), comes only in the newer `limits`
 * list, as `weekly_scoped`; it becomes `seven_day_<model>`.
 */
export function parseUsage(body: unknown): UsageLimit[] {
  if (!body || typeof body !== "object") return [];
  const limits: UsageLimit[] = [];
  for (const [id, window] of Object.entries(body)) {
    if (!/^(five_hour|seven_day(_[a-z0-9_]+)?)$/.test(id)) continue;
    if (!window || typeof window !== "object") continue;
    const { utilization, resets_at } = window as { utilization?: unknown; resets_at?: unknown };
    if (typeof utilization !== "number" || !Number.isFinite(utilization)) continue;
    const used = Math.round(Math.min(100, Math.max(0, utilization)));
    const reset = typeof resets_at === "string" ? Date.parse(resets_at) : Number.NaN;
    limits.push({
      id,
      windowMinutes: id === "five_hour" ? 300 : 10_080,
      usedPercent: used,
      exceeded: used >= 100,
      resetAt: Number.isFinite(reset) ? reset : null,
    });
  }
  const listed = (body as { limits?: unknown }).limits;
  for (const entry of Array.isArray(listed) ? listed : []) {
    if (!entry || typeof entry !== "object") continue;
    const { kind, percent, resets_at, scope } = entry as {
      kind?: unknown;
      percent?: unknown;
      resets_at?: unknown;
      scope?: { model?: { display_name?: unknown } | null } | null;
    };
    const model = scope?.model?.display_name;
    if (kind !== "weekly_scoped" || typeof model !== "string" || !model.trim()) continue;
    if (typeof percent !== "number" || !Number.isFinite(percent)) continue;
    const id = `seven_day_${model
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")}`;
    if (limits.some((l) => l.id === id)) continue;
    const used = Math.round(Math.min(100, Math.max(0, percent)));
    const reset = typeof resets_at === "string" ? Date.parse(resets_at) : Number.NaN;
    limits.push({
      id,
      windowMinutes: 10_080,
      usedPercent: used,
      exceeded: used >= 100,
      resetAt: Number.isFinite(reset) ? reset : null,
    });
  }
  return limits;
}

/**
 * The account's token where Claude Code keeps it: the keychain on macOS, else (or when that has
 * none) `.credentials.json` in the account's config folder. It is read, never written or
 * refreshed: refreshing would replace the token the CLI holds.
 */
async function readClaudeToken(homeDir: string | null): Promise<ClaudeToken | null> {
  if (process.platform === "darwin") {
    const text = await new Promise<string | null>((resolve) => {
      execFile(
        "/usr/bin/security",
        ["find-generic-password", "-s", keychainService(homeDir), "-w"],
        { timeout: 5_000 },
        (error, stdout) => resolve(error ? null : stdout),
      );
    });
    const token = text ? parseCredentials(text) : null;
    if (token) return token;
  }
  const folder = homeDir ?? path.join(homedir(), ".claude");
  try {
    return parseCredentials(await readFile(path.join(folder, ".credentials.json"), "utf8"));
  } catch {
    return null;
  }
}

export interface ClaudeLimits {
  /** Reads the windows soon, unless they were read in the past minute (a turn just ended). */
  check(): void;
  stop(): void;
}

/**
 * Reads each signed-in Claude account's usage windows from Anthropic, as claude.ai's usage page
 * does, every five minutes and after turns (decision 256); and each Codex account's through its
 * own CLI, when `readCodex` is given (decision 265). The CLI's own reports name a window
 * but rarely its share. The request carries the account's token and nothing else of the user's;
 * an expired token, a failed request or an odd answer leaves the stored windows as they were.
 */
export function createClaudeLimits(deps: {
  instances(): InstanceView[];
  report(instanceId: InstanceId, limits: UsageLimit[]): void;
  now(): number;
  scheduler: Scheduler;
  fetch?: typeof fetch;
  readToken?: (homeDir: string | null) => Promise<ClaudeToken | null>;
  /**
   * A Codex account's windows, read through its own CLI between turns (decision 265); null when
   * it cannot be read. Left out, Codex accounts are read only from their turns.
   */
  readCodex?: (instance: InstanceView) => Promise<UsageLimit[] | null>;
  onError?: (error: unknown) => void;
}): ClaudeLimits {
  const get = deps.fetch ?? fetch;
  const readToken = deps.readToken ?? readClaudeToken;
  let lastAt = Number.NEGATIVE_INFINITY;
  let running: Promise<void> | null = null;
  let stopped = false;

  const readOne = async (instance: InstanceView) => {
    const token = await readToken(instance.homeDir);
    if (!token || (token.expiresAt !== null && token.expiresAt <= deps.now())) return;
    const response = await get(CLAUDE_USAGE_URL, {
      headers: {
        Authorization: `Bearer ${token.accessToken}`,
        "anthropic-beta": "oauth-2025-04-20",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Claude usage: HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_BYTES) throw new Error("Claude usage: the answer is too large");
    const limits = parseUsage(JSON.parse(text));
    if (limits.length > 0 && !stopped) deps.report(instance.id, limits);
  };

  const readCodexOne = async (instance: InstanceView) => {
    const limits = await deps.readCodex?.(instance);
    if (limits && limits.length > 0 && !stopped) deps.report(instance.id, limits);
  };

  const readAll = async () => {
    lastAt = deps.now();
    const accounts = deps
      .instances()
      .filter(
        (i) =>
          (i.kind === "claude" || (i.kind === "codex" && deps.readCodex)) &&
          i.enabled &&
          i.available &&
          i.authState !== "needs-login",
      );
    for (const instance of accounts) {
      try {
        if (instance.kind === "claude") await readOne(instance);
        else await readCodexOne(instance);
      } catch (error) {
        deps.onError?.(error);
      }
    }
  };

  const run = () => {
    if (stopped || running) return;
    running = readAll().finally(() => {
      running = null;
    });
  };

  let cancel = deps.scheduler.setTimeout(function tick() {
    run();
    cancel = deps.scheduler.setTimeout(tick, EVERY_MS);
  }, FIRST_MS);

  return {
    check() {
      if (deps.now() - lastAt >= AT_MOST_MS) run();
    },
    stop() {
      stopped = true;
      cancel();
    },
  };
}
