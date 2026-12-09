import { describe, expect, it } from "vitest";
import { retryAccount } from "./retryAccount.ts";

const NOW = 1_000;
const account = (
  id: string,
  kind: string,
  over: Partial<Parameters<typeof retryAccount>[1][number]> = {},
) => ({
  id,
  kind,
  enabled: true,
  available: true,
  sortOrder: 0,
  limits: [] as { exceeded: boolean; resetAt: number | null }[],
  ...over,
});
const limited = [{ exceeded: true, resetAt: NOW + 60_000 }];

describe("retryAccount (decision 264)", () => {
  it("prefers another account of the same provider, which continues the conversation", () => {
    const accounts = [
      account("codex", "codex", { sortOrder: 0 }),
      account("work", "claude", { limits: limited }),
      account("personal", "claude", { sortOrder: 2 }),
    ];
    expect(retryAccount("work", accounts, NOW)?.id).toBe("personal");
  });

  it("falls back to another provider, and skips limited, off and replay accounts", () => {
    const accounts = [
      account("work", "claude", { limits: limited }),
      account("off", "claude", { enabled: false }),
      account("full", "claude", { limits: limited }),
      account("replay", "replay"),
      account("codex", "codex"),
    ];
    expect(retryAccount("work", accounts, NOW)?.id).toBe("codex");
    expect(retryAccount("work", accounts.slice(0, 4), NOW)).toBeNull();
  });

  it("counts a limit whose reset has passed as usable again", () => {
    const accounts = [
      account("work", "claude", { limits: limited }),
      account("personal", "claude", { limits: [{ exceeded: true, resetAt: NOW - 1 }] }),
    ];
    expect(retryAccount("work", accounts, NOW)?.id).toBe("personal");
  });
});
