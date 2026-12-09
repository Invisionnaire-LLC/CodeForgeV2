import { describe, expect, it } from "vitest";
import { accountStatus, addAccountStep } from "./accountStatus.ts";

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

describe("addAccountStep", () => {
  const added = (over: Partial<Parameters<typeof addAccountStep>[1][number]> = {}) => ({
    id: "ins_new",
    kind: "claude",
    homeDir: "/Users/me/.claude-work",
    authState: "unknown" as const,
    ...over,
  });

  it("asks for a name until the account is added", () => {
    expect(addAccountStep(null, [added()])).toEqual({ step: "name" });
  });

  it("waits for the added account to arrive", () => {
    expect(addAccountStep("/Users/me/.claude-work", [])).toEqual({ step: "adding" });
    expect(addAccountStep("/Users/me/.claude-work", [added({ kind: "codex" })])).toEqual({
      step: "adding",
    });
  });

  it("signs the account in, and is done once the sign-in check passes", () => {
    expect(addAccountStep("/Users/me/.claude-work", [added()])).toEqual({
      step: "sign-in",
      instanceId: "ins_new",
    });
    expect(addAccountStep("/Users/me/.claude-work", [added({ authState: "needs-login" })])).toEqual(
      { step: "sign-in", instanceId: "ins_new" },
    );
    expect(addAccountStep("/Users/me/.claude-work", [added({ authState: "ok" })])).toEqual({
      step: "signed-in",
      instanceId: "ins_new",
    });
  });

  it("finds the folder whatever its letter case (Windows)", () => {
    expect(
      addAccountStep("C:\\Users\\Me\\.claude-work", [
        added({ homeDir: "c:\\users\\me\\.claude-work" }),
      ]),
    ).toEqual({ step: "sign-in", instanceId: "ins_new" });
  });
});
