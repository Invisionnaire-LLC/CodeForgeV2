import type {
  CustomModuleView,
  ItemView,
  RunView,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import {
  changedItems,
  FEED_TEXT_LIMIT,
  feedItem,
  moduleRequest,
  runningRun,
  serviceFor,
  threadSnapshot,
} from "./moduleBridge.ts";

const threadId = "thr_0190b3a5-7c1e-7abc-8def-0123456789ab" as ThreadId;
const module = {
  id: "mod_0190b3a5-7c1e-7abc-8def-0123456789ab",
  name: "Weather",
  icon: "globe",
  size: { w: 3, h: 6 },
  min: { w: 2, h: 2 },
  page: "a".repeat(64),
  reads: ["thread", "changes", "files", "file", "pullRequest", "usage"],
  powers: [],
  off: [],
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
    expect(ask({ op: "read", name: "files", params: { dir: "x".repeat(21 * 1024) } })).toBeNull();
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

describe("a custom module's powers (decision 323)", () => {
  const strong = {
    ...module,
    reads: [...module.reads, "image", "limits"],
    powers: ["feed", "act", "write", "run", "network"],
  } as CustomModuleView;
  const map = (m: CustomModuleView, request: Record<string, unknown>) =>
    serviceFor({ id: 1, ...request } as never, m, threadId);

  it("takes the new requests, with room for a file and a message", () => {
    expect(ask({ op: "send", value: "hi" })).toMatchObject({ op: "send", value: "hi" });
    expect(
      ask({ op: "write", params: { path: "a.png", base64: true }, value: "A".repeat(200_000) }),
    ).not.toBeNull();
    expect(ask({ op: "send", value: "x".repeat(100_001) })).toBeNull();
    expect(ask({ op: "send" })).toBeNull();
    expect(ask({ op: "write", params: { path: "a" } })).toBeNull();
  });

  it("maps acting, writing and running to the device's own commands and calls", () => {
    expect(map(strong, { op: "send", value: "go" })).toEqual({
      command: "run.send",
      payload: { threadId, text: "go" },
    });
    expect(map(strong, { op: "answer", params: { askId: "ask_1", optionId: "allow" } })).toEqual({
      command: "ask.respond",
      payload: { askId: "ask_1", answer: { optionId: "allow" } },
    });
    expect(map(strong, { op: "compose", value: "draft" })).toEqual({
      local: "compose",
      text: "draft",
    });
    expect(map(strong, { op: "stop" })).toEqual({ local: "stop" });
    expect(map(strong, { op: "preview", params: { url: "http://localhost:5173" } })).toEqual({
      local: "preview",
      url: "http://localhost:5173",
    });
    expect(map(strong, { op: "preview", params: { url: "javascript:alert(1)" } })).toHaveProperty(
      "refuse",
    );
    expect(map(strong, { op: "write", params: { path: "a.json" }, value: "{}" })).toEqual({
      method: "files.write",
      params: { threadId, path: "a.json", text: "{}" },
    });
    expect(
      map(strong, { op: "write", params: { path: "a.png", base64: true }, value: "AAAA" }),
    ).toEqual({ method: "files.write", params: { threadId, path: "a.png", base64: "AAAA" } });
    expect(map(strong, { op: "run", params: { command: "ls", timeoutMs: 500 } })).toEqual({
      method: "terminal.exec",
      params: { threadId, command: "ls", timeoutMs: 500 },
    });
    expect(map(strong, { op: "read", name: "items" })).toEqual({ local: "items" });
    expect(map(strong, { op: "watch", name: "asks" })).toEqual({ local: "asks" });
    expect(map(strong, { op: "read", name: "image", params: { path: "a.png" } })).toEqual({
      local: "image",
      path: "a.png",
    });
    expect(map(strong, { op: "watch", name: "limits" })).toEqual({ local: "limits" });
  });

  it("refuses a power the module did not ask for, or the user switched off", () => {
    for (const request of [
      { op: "send", value: "go" },
      { op: "stop" },
      { op: "write", params: { path: "a" }, value: "" },
      { op: "run", params: { command: "ls" } },
      { op: "watch", name: "items" },
      { op: "read", name: "runs" },
      { op: "read", name: "image", params: { path: "a.png" } },
    ]) {
      expect(map(module, request), JSON.stringify(request)).toHaveProperty("refuse");
    }
    const off = { ...strong, off: ["run"] } as CustomModuleView;
    expect(map(off, { op: "run", params: { command: "ls" } })).toEqual({
      refuse:
        "This module's run power is off; the user can switch it on in Arrange → Your modules.",
    });
    expect(map(off, { op: "send", value: "go" })).toHaveProperty("command");
  });

  it("cuts long strings in a feed item and sends only items that changed", () => {
    const item = (id: string, sequence: number, output: string) =>
      ({
        id,
        threadId,
        runId: "run_1",
        sequence,
        kind: "command",
        status: "running",
        startedAt: 1,
        endedAt: null,
        payload: { command: "ls", output },
        parentItemId: null,
      }) as unknown as ItemView;
    const long = feedItem(item("a", 1, "x".repeat(FEED_TEXT_LIMIT + 50)));
    expect((long.payload as { output: string }).output).toHaveLength(FEED_TEXT_LIMIT);
    const a = item("a", 1, "");
    const b = item("b", 2, "");
    const before = { a, b };
    const b2 = { ...b, status: "done" } as ItemView;
    const c = item("c", 3, "");
    expect(changedItems({ a, b: b2, c }, before).map((i) => i.id)).toEqual(["b", "c"]);
  });

  it("finds the run a module's stop would end", () => {
    const run = (id: string, status: string) => ({ id, status }) as unknown as RunView;
    expect(runningRun({ a: run("a", "completed"), b: run("b", "running") })?.id).toBe("b");
    expect(runningRun({ a: run("a", "completed") })).toBeNull();
  });
});
