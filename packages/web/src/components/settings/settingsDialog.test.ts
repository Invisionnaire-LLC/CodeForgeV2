import { describe, expect, it } from "vitest";
import { settingsTargetOf } from "./settingsDialog.ts";

describe("old Settings addresses open the Settings window (decision 324)", () => {
  it("opens the page an address named", () => {
    expect(settingsTargetOf("/settings/threads")).toEqual({ page: "/settings/threads" });
    expect(settingsTargetOf("/settings/appearance/")).toEqual({ page: "/settings/appearance" });
  });

  it("opens one account's page, and a setting named after #", () => {
    expect(settingsTargetOf("/settings/accounts/claude%3A1")).toEqual({
      page: "/settings/accounts",
      account: "claude:1",
    });
    expect(settingsTargetOf("/settings/threads", "#worktree-dir")).toEqual({
      page: "/settings/threads",
      anchor: "worktree-dir",
    });
  });

  it("knows no other address", () => {
    expect(settingsTargetOf("/settings/nope")).toBeNull();
    expect(settingsTargetOf("/settings")).toBeNull();
    expect(settingsTargetOf("/thread/abc")).toBeNull();
    expect(settingsTargetOf("/settings/threads/extra")).toBeNull();
  });
});
