import type { GitStatus } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { canPush } from "./canPush.ts";

const clean: GitStatus = {
  repo: true,
  branch: "main",
  upstream: "origin/main",
  ahead: 0,
  behind: 0,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  detached: false,
  busy: null,
  remote: "git@example.invalid:app.git",
};

describe("Push", () => {
  it("is off once the branch is level with its upstream", () => {
    expect(canPush(clean)).toBe(false);
    expect(canPush({ ...clean, behind: 2 })).toBe(false);
  });

  it("is on with commits to push or no upstream yet", () => {
    expect(canPush({ ...clean, ahead: 1 })).toBe(true);
    expect(canPush({ ...clean, upstream: null })).toBe(true);
  });

  it("is off with no remote or no branch", () => {
    expect(canPush({ ...clean, ahead: 1, remote: null })).toBe(false);
    expect(canPush({ ...clean, ahead: 1, branch: null, detached: true })).toBe(false);
  });
});
