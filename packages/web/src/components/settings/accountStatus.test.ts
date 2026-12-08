import { describe, expect, it } from "vitest";
import { accountStatus } from "./accountStatus.ts";

const account = (over: Partial<Parameters<typeof accountStatus>[0]> = {}) => ({
  kind: "claude",
  enabled: true,
  available: true,
  authState: "ok" as const,
  ...over,
});

describe("accountStatus", () => {
  it("says off before anything else, then unavailable", () => {
    expect(accountStatus(account({ enabled: false, available: false }))).toEqual({
      state: "off",
      tone: "muted",
    });
    expect(accountStatus(account({ available: false }))).toEqual({
      state: "unavailable",
      tone: "muted",
    });
  });

  it("follows the sign-in check for a CLI account", () => {
    expect(accountStatus(account())).toEqual({ state: "ok", tone: "ok" });
    expect(accountStatus(account({ authState: "needs-login" }))).toEqual({
      state: "needs-login",
      tone: "warn",
    });
    expect(accountStatus(account({ authState: "unknown" }))).toEqual({
      state: "unknown",
      tone: "muted",
    });
  });

  it("calls the replay account and an unchecked ACP agent ready", () => {
    expect(accountStatus(account({ kind: "replay", authState: "unknown" }))).toEqual({
      state: "ready",
      tone: "ok",
    });
    expect(accountStatus(account({ kind: "acp:gemini", authState: "unknown" }))).toEqual({
      state: "ready",
      tone: "ok",
    });
    expect(accountStatus(account({ kind: "acp:gemini", authState: "needs-login" }))).toEqual({
      state: "needs-login",
      tone: "warn",
    });
  });
});
