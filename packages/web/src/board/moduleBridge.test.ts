import type { CustomModuleView, ThreadId, ThreadView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { moduleRequest, serviceFor, threadSnapshot } from "./moduleBridge.ts";

const threadId = "thr_0190b3a5-7c1e-7abc-8def-0123456789ab" as ThreadId;
const module = {
  id: "mod_0190b3a5-7c1e-7abc-8def-0123456789ab",
  name: "Weather",
  icon: "globe",
  size: { w: 3, h: 6 },
  min: { w: 2, h: 2 },
  page: "a".repeat(64),
  reads: ["thread", "changes", "files", "file", "pullRequest", "usage"],
  threadId: null,
  createdAt: 1,
  updatedAt: 1,
} as unknown as CustomModuleView;
const ask = (fields: Record<string, unknown>) =>
  moduleRequest({ codeforgePage: 1, type: "request", id: 1, ...fields });

describe("a custom module's requests (decision 319)", () => {
  it("takes a well-formed request", () => {
    expect(ask({ op: "read", name: "files", params: { dir: "src" } })).toEqual({
      id: 1,
      op: "read",
      name: "files",
      params: { dir: "src" },
    });
    expect(ask({ op: "data.set", key: "note", value: null })).toMatchObject({ key: "note" });
  });

  it("ignores anything else a page posts", () => {
    expect(moduleRequest({ type: "request", id: 1, op: "read", name: "thread" })).toBeNull();
    expect(moduleRequest(null)).toBeNull();
    expect(moduleRequest("read")).toBeNull();
    expect(ask({ op: "delete", name: "thread" })).toBeNull();
    expect(ask({ id: "1", op: "read", name: "thread" })).toBeNull();
    expect(ask({ op: "read", name: "files", params: { dir: "x".repeat(5 * 1024) } })).toBeNull();
    expect(ask({ op: "read", name: "files", params: ["src"] })).toBeNull();
    expect(ask({ op: "data.set", key: "note", value: "x".repeat(65 * 1024) })).toBeNull();
    expect(ask({ op: "data.set", value: "x" })).toBeNull();
    expect(ask({ op: "read" })).toBeNull();
  });

  it("maps each read to the device's own service call for the thread", () => {
    const read = (name: string, params?: Record<string, unknown>) =>
      serviceFor({ id: 1, op: "read", name, ...(params ? { params } : {}) }, module, threadId);
    expect(read("changes")).toEqual({ method: "git.status", params: { threadId } });
    expect(read("files", { dir: "src" })).toEqual({
      method: "files.list",
      params: { threadId, dir: "src" },
    });
    expect(read("files")).toEqual({ method: "files.list", params: { threadId, dir: "" } });
    expect(read("file", { path: "README.md" })).toEqual({
      method: "files.read",
      params: { threadId, path: "README.md" },
    });
    expect(read("pullRequest")).toEqual({
      method: "git.pullRequestStatus",
      params: { threadId },
    });
    expect(read("usage")).toMatchObject({ method: "usage.summary", params: { days: 1 } });
    expect(read("thread")).toEqual({ local: "thread" });
  });

  it("refuses a read the module did not ask for", () => {
    const narrow = { ...module, reads: ["thread"] } as CustomModuleView;
    expect(serviceFor({ id: 1, op: "read", name: "changes" }, narrow, threadId)).toEqual({
      refuse: "This module did not ask to read changes.",
    });
    expect(serviceFor({ id: 1, op: "watch", name: "changes" }, narrow, threadId)).toHaveProperty(
      "refuse",
    );
    expect(serviceFor({ id: 1, op: "read", name: "secrets" }, module, threadId)).toHaveProperty(
      "refuse",
    );
  });

  it("maps the module's own data to its store", () => {
    expect(serviceFor({ id: 1, op: "data.get" }, module, threadId)).toEqual({
      method: "module.data.get",
      params: { moduleId: module.id },
    });
    expect(
      serviceFor({ id: 1, op: "data.set", key: "note", value: "hi" }, module, threadId),
    ).toEqual({
      method: "module.data.set",
      params: { moduleId: module.id, key: "note", value: "hi" },
    });
  });

  it("gives a page what it may know of the thread", () => {
    const thread = {
      id: threadId,
      title: "Fix login",
      status: "running",
      modelSelection: { model: "opus", effort: null, agentMode: null },
      worktree: { path: "/secret/path", branch: "fix-login", state: "ready" },
      context: { used: 10, limit: 100 },
      lastActivityAt: 5,
    } as unknown as ThreadView;
    const snapshot = threadSnapshot(thread, { label: "Work" } as never);
    expect(snapshot).toEqual({
      title: "Fix login",
      status: "running",
      model: "opus",
      account: "Work",
      branch: "fix-login",
      context: { used: 10, limit: 100 },
      lastActivityAt: 5,
    });
    expect(JSON.stringify(snapshot)).not.toContain("/secret/path");
  });
});
