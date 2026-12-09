import type { InstanceId, InstanceView, UsageLimit } from "@codeforge/contracts";
import { createManualScheduler } from "@codeforge/shared";
import { describe, expect, it, vi } from "vitest";
import {
  CLAUDE_USAGE_URL,
  type ClaudeToken,
  createClaudeLimits,
  keychainService,
  parseCredentials,
  parseUsage,
} from "./claudeLimits.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));

const ANSWER = {
  five_hour: { utilization: 6, resets_at: "2026-12-09T15:00:00.000+00:00" },
  seven_day: { utilization: 43.4, resets_at: "2026-12-13T15:00:00.000+00:00" },
  seven_day_opus: null,
  seven_day_fable: { utilization: 47, resets_at: null },
  extra_usage: { is_enabled: false, utilization: null },
  limits: [
    { kind: "weekly_all", group: "weekly", percent: 43, scope: null },
    {
      kind: "weekly_scoped",
      group: "weekly",
      percent: 52.4,
      resets_at: "2026-12-13T15:00:00.000+00:00",
      scope: { model: { id: null, display_name: "Sonnet" } },
    },
    // Already listed above as its own field: not twice.
    { kind: "weekly_scoped", percent: 1, scope: { model: { display_name: "Fable" } } },
  ],
};

const account = (id: string, over: Partial<InstanceView> = {}) =>
  ({
    id: id as InstanceId,
    kind: "claude",
    enabled: true,
    available: true,
    authState: "ok",
    homeDir: null,
    ...over,
  }) as InstanceView;

describe("Claude usage windows (decision 256)", () => {
  it("names the keychain item per config folder", () => {
    expect(keychainService(null)).toBe("Claude Code-credentials");
    expect(keychainService("/home/me/.claude-work")).toBe("Claude Code-credentials-95e632f0");
  });

  it("reads the token from Claude Code's credentials", () => {
    expect(
      parseCredentials('{"claudeAiOauth":{"accessToken":"tok","expiresAt":5,"refreshToken":"r"}}'),
    ).toEqual({ accessToken: "tok", expiresAt: 5 });
    expect(parseCredentials('{"claudeAiOauth":{}}')).toBeNull();
    expect(parseCredentials("not json")).toBeNull();
  });

  it("keeps only the windows the account has, with their shares and resets", () => {
    expect(parseUsage(ANSWER)).toEqual([
      {
        id: "five_hour",
        windowMinutes: 300,
        usedPercent: 6,
        exceeded: false,
        resetAt: Date.parse("2026-12-09T15:00:00.000Z"),
      },
      {
        id: "seven_day",
        windowMinutes: 10_080,
        usedPercent: 43,
        exceeded: false,
        resetAt: Date.parse("2026-12-13T15:00:00.000Z"),
      },
      {
        id: "seven_day_fable",
        windowMinutes: 10_080,
        usedPercent: 47,
        exceeded: false,
        resetAt: null,
      },
      {
        id: "seven_day_sonnet",
        windowMinutes: 10_080,
        usedPercent: 52,
        exceeded: false,
        resetAt: Date.parse("2026-12-13T15:00:00.000Z"),
      },
    ]);
    // A weekly-only account: no 5-hour window, so no 5-hour bar.
    expect(parseUsage({ five_hour: null, seven_day: { utilization: 100 } })).toEqual([
      { id: "seven_day", windowMinutes: 10_080, usedPercent: 100, exceeded: true, resetAt: null },
    ]);
    expect(parseUsage(null)).toEqual([]);
  });

  it("reads signed-in accounts on a timer and after turns, and skips what it cannot read", async () => {
    const scheduler = createManualScheduler();
    const now = () => scheduler.clock.now();
    const tokens: Record<string, ClaudeToken | null> = {
      "/work": { accessToken: "work-token", expiresAt: null },
      "/old": { accessToken: "old-token", expiresAt: now() - 1 },
    };
    const fetch = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify(ANSWER), { status: 200 }),
    );
    const reports: [InstanceId, UsageLimit[]][] = [];
    const limits = createClaudeLimits({
      instances: () => [
        account("ins_work", { homeDir: "/work" }),
        account("ins_old", { homeDir: "/old" }),
        account("ins_out", { homeDir: "/work", authState: "needs-login" }),
        account("ins_codex", { kind: "codex", homeDir: "/work" }),
      ],
      report: (id, l) => reports.push([id, l]),
      now,
      scheduler,
      fetch: fetch as typeof globalThis.fetch,
      readToken: async (homeDir) => tokens[homeDir ?? ""] ?? null,
    });
    expect(fetch).not.toHaveBeenCalled();
    scheduler.advance(5_000);
    await settle();
    // Only the signed-in Claude account with a live token is asked, with its own token.
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(CLAUDE_USAGE_URL);
    expect(init?.headers).toMatchObject({ Authorization: "Bearer work-token" });
    expect(reports.map(([id, l]) => [id, l.length])).toEqual([["ins_work", 4]]);
    // A turn that ends within the minute does not ask again; one after it does.
    limits.check();
    await settle();
    expect(fetch).toHaveBeenCalledTimes(1);
    scheduler.clock.advance(60_000);
    limits.check();
    await settle();
    expect(fetch).toHaveBeenCalledTimes(2);
    // A failed request reports nothing; the timer goes on.
    fetch.mockResolvedValueOnce(new Response("no", { status: 401 }));
    scheduler.advance(5 * 60_000);
    await settle();
    expect(reports).toHaveLength(2);
    limits.stop();
    scheduler.advance(10 * 60_000);
    await settle();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("reads Codex accounts through their CLI when it can (decision 265)", async () => {
    const scheduler = createManualScheduler();
    const reports: [InstanceId, UsageLimit[]][] = [];
    const weekly: UsageLimit = {
      id: "primary",
      windowMinutes: 10_080,
      usedPercent: 68,
      exceeded: false,
      resetAt: null,
    };
    const readCodex = vi.fn(async (instance: { id: string }) =>
      instance.id === "ins_codex" ? [weekly] : null,
    );
    createClaudeLimits({
      instances: () => [
        account("ins_codex", { kind: "codex" }),
        account("ins_codex_off", { kind: "codex", authState: "needs-login" }),
        account("ins_none", { kind: "codex", homeDir: "/none" }),
      ],
      report: (id, l) => reports.push([id, l]),
      now: () => scheduler.clock.now(),
      scheduler,
      fetch: vi.fn() as never,
      readToken: async () => null,
      readCodex,
    });
    scheduler.advance(5_000);
    await settle();
    expect(readCodex).toHaveBeenCalledTimes(2);
    expect(reports).toEqual([["ins_codex", [weekly]]]);
  });
});
