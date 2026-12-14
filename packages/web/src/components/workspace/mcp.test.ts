import type { ItemStatus, ItemView, ProjectId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import {
  AFTERGLOW_MS,
  justUsed,
  mcpCallName,
  mcpGroups,
  mcpProjectUse,
  mcpRowUse,
  mcpServers,
  mcpSummary,
  mcpThreadUse,
} from "./mcp.ts";

let sequence = 0;
function call(name: string, status: ItemStatus = "done", kind = "tool-call"): ItemView {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    threadId: "thread-1",
    runId: "run-1",
    sequence,
    kind,
    status,
    startedAt: sequence * 1000,
    endedAt: status === "running" ? null : sequence * 1000 + 500,
    payload: { name, summary: "" },
    parentItemId: null,
  } as unknown as ItemView;
}

const claude = {
  kind: "claude",
  connectors: [
    { name: "claude.ai Gmail", status: "connected" as const },
    { name: "claude.ai Google Drive", status: "connected" as const },
    { name: "claude.ai Notion", status: "needs-auth" as const },
  ],
  connectorsOff: { all: false, names: ["claude.ai ClickUp"] },
};

describe("mcpCallName (decision 275)", () => {
  it("reads Claude's mcp__server__tool, and Codex's server: tool only on Codex", () => {
    expect(mcpCallName("mcp__claude_ai_Gmail__search_threads", false)).toEqual({
      server: "claude_ai_Gmail",
      tool: "search_threads",
    });
    expect(mcpCallName("figma: get_screenshot", true)).toEqual({
      server: "figma",
      tool: "get_screenshot",
    });
    // An ACP agent's tool title looks like Codex's form.
    expect(mcpCallName("Fetch: https://example.com", false)).toBeNull();
    expect(mcpCallName("Bash", true)).toBeNull();
  });
});

describe("mcpServers (decision 275)", () => {
  it("lists CodeForge first, then connectors by label with the off ones last", () => {
    const rows = mcpServers(claude, []);
    expect(rows.map((r) => [r.label, r.source, r.state])).toEqual([
      ["codeforge", "codeforge", "connected"],
      ["Gmail", "claudeai", "connected"],
      ["Google Drive", "claudeai", "connected"],
      ["Notion", "claudeai", "needs-auth"],
      ["ClickUp", "claudeai", "off"],
    ]);
  });

  it("matches calls to their connector, counts failures and marks the one running", () => {
    const rows = mcpServers(claude, [
      call("mcp__claude_ai_Google_Drive__search_files"),
      call("mcp__claude_ai_Google_Drive__read_file", "failed"),
      call("mcp__codeforge__open_preview"),
      call("Bash"),
      call("mcp__claude_ai_Gmail__get_thread", "running"),
      // Not a tool call: an MCP-looking name elsewhere counts for nothing.
      call("mcp__claude_ai_Gmail__x", "done", "command"),
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.label, r]));
    expect(by["Google Drive"]?.calls.map((c) => c.tool)).toEqual(["search_files", "read_file"]);
    expect(by["Google Drive"]?.failed).toBe(1);
    expect(by.codeforge?.calls).toHaveLength(1);
    expect(by.Gmail?.running?.tool).toBe("get_thread");
    expect(mcpSummary(rows)).toEqual({
      connected: 3,
      "needs-auth": 1,
      pending: 0,
      failed: 0,
      off: 1,
      busy: 1,
    });
  });

  it("adds a server only its calls show, and keeps the order while calls come and go", () => {
    const rows = mcpServers(undefined, [
      call("mcp__acme__ping"),
      call("mcp__codeforge__set_theme"),
    ]);
    expect(rows.map((r) => [r.key, r.source])).toEqual([
      ["codeforge", "codeforge"],
      ["acme", "agent"],
    ]);
  });
});

const QUIET = new Array<number>(24).fill(0);
/** A project's counts for one tool name, all called in the last hour, the latest at 50. */
const counted = (name: string, codex: boolean, count: number, failed: number) => ({
  name,
  codex,
  count,
  failed,
  last: name.includes("search_threads") ? 50 : 10,
  hours: QUIET.map((n, i) => (i === 23 ? count : n)),
});

describe("mcpProjectUse (decision 276)", () => {
  it("adds the project's calls up by server and tool, most used first", () => {
    const use = mcpProjectUse([
      counted("mcp__claude_ai_Gmail__search_threads", false, 4, 1),
      counted("mcp__codeforge__show_page", false, 3, 0),
      counted("mcp__claude_ai_Gmail__get_thread", false, 5, 0),
      counted("figma: get_screenshot", true, 3, 0),
      // A Claude thread's tool title that looks like Codex's form is not an MCP call.
      counted("Fetch: https://example.com", false, 9, 0),
    ]);
    expect([...use.keys()]).toEqual(["claude_ai_Gmail", "codeforge", "figma"]);
    expect(use.get("claude_ai_Gmail")).toEqual({
      count: 9,
      failed: 1,
      last: 50,
      hours: QUIET.map((n, i) => (i === 23 ? 9 : n)),
      tools: [
        { tool: "get_thread", count: 5, failed: 0 },
        { tool: "search_threads", count: 4, failed: 1 },
      ],
    });
  });

  it("counts a thread's own calls the same way until the project's arrive", () => {
    const rows = mcpServers(claude, [
      call("mcp__codeforge__show_page"),
      call("mcp__codeforge__show_page", "failed"),
      call("mcp__codeforge__set_theme"),
    ]);
    const latest = Math.max(...(rows[0]?.calls ?? []).map((c) => c.startedAt));
    expect(mcpThreadUse(rows[0]?.calls ?? [], latest)).toEqual({
      count: 3,
      failed: 1,
      last: latest,
      hours: QUIET.map((n, i) => (i === 23 ? 3 : n)),
      tools: [
        { tool: "show_page", count: 2, failed: 1 },
        { tool: "set_theme", count: 1, failed: 0 },
      ],
    });
  });
});

describe("mcpServers with local servers (decision 280)", () => {
  it("lists the account's local servers, the ones not turned on as off and last", () => {
    const account = {
      ...claude,
      localMcp: [
        { name: "unityMCP", source: "claude-desktop" as const, transport: "local" as const },
        { name: "godot", source: "claude-code" as const, transport: "local" as const },
      ],
      localMcpOn: ["unityMCP"],
    };
    const servers = mcpServers(account, []);
    expect(servers.find((s) => s.key === "unityMCP")).toMatchObject({
      label: "unityMCP",
      source: "local",
      state: "pending",
    });
    expect(servers.find((s) => s.key === "godot")).toMatchObject({
      label: "godot",
      source: "local",
      state: "off",
    });
    expect(servers.at(-1)?.key).toBe("godot");
    const called = mcpServers(account, [call("mcp__godot__run_project")]);
    expect(called.find((s) => s.key === "godot")).toMatchObject({ source: "local", state: "off" });
  });
});

describe("mcpServers with plugin and project servers (decision 311)", () => {
  it("lists a project's own servers in its threads only, over a shared name", () => {
    const account = {
      ...claude,
      localMcp: [
        { name: "db", source: "claude-code" as const, transport: "remote" as const },
        {
          name: "db",
          source: "project" as const,
          transport: "local" as const,
          projectId: "prj_1" as ProjectId,
        },
        {
          name: "plugin:deploy-on-aws:awsiac",
          source: "plugin" as const,
          transport: "local" as const,
        },
      ],
      localMcpOn: ["prj_1:db"],
    };
    const local = (projectId: string | null) =>
      mcpServers(account, [], projectId)
        .filter((s) => s.source === "local")
        .map((s) => [s.key, s.label, s.state, s.origin]);
    expect(local("prj_1")).toEqual([
      ["db", "db", "pending", { source: "project", transport: "local", projectId: "prj_1" }],
      [
        "plugin_deploy-on-aws_awsiac",
        "awsiac",
        "off",
        { source: "plugin", transport: "local", plugin: "deploy-on-aws" },
      ],
    ]);
    expect(local("prj_2").map((row) => [row[0], row[2]])).toEqual([
      ["plugin_deploy-on-aws_awsiac", "off"],
      ["db", "off"],
    ]);
  });
});

describe("mcpGroups (decision 310)", () => {
  it("puts the servers in sections by source, leaving out an empty one", () => {
    const account = {
      ...claude,
      localMcp: [
        { name: "unityMCP", source: "claude-desktop" as const, transport: "local" as const },
      ],
      localMcpOn: [],
    };
    const groups = mcpGroups(mcpServers(account, []));
    expect(groups.map((g) => [g.source, g.servers.map((s) => s.label)])).toEqual([
      ["codeforge", ["codeforge"]],
      ["claudeai", ["Gmail", "Google Drive", "Notion", "ClickUp"]],
      ["local", ["unityMCP"]],
    ]);
    const local = groups[2]?.servers[0];
    expect(local).toMatchObject({
      name: "unityMCP",
      on: false,
      origin: { source: "claude-desktop", transport: "local" },
    });
    expect(groups[1]?.servers[0]).toMatchObject({ name: "claude.ai Gmail", on: true });
  });
});

describe("mcpGroups by use (decision 320)", () => {
  it("puts each section's most called server first, an off one counting none", () => {
    const servers = mcpServers(claude, [
      call("mcp__claude_ai_Notion__search"),
      call("mcp__claude_ai_Google_Drive__search"),
      call("mcp__claude_ai_Google_Drive__fetch"),
    ]);
    const project = mcpProjectUse([counted("mcp__claude_ai_ClickUp__search", false, 40, 0)]);
    const groups = mcpGroups(servers, (server) => mcpRowUse(server, project, 0));
    expect(groups[1]?.servers.map((s) => s.label)).toEqual([
      "Google Drive",
      "Notion",
      "Gmail",
      "ClickUp",
    ]);
  });

  it("prefers the project's counts once they arrive", () => {
    const servers = mcpServers(claude, [call("mcp__claude_ai_Gmail__search")]);
    const project = mcpProjectUse([
      counted("mcp__claude_ai_Gmail__search", false, 2, 0),
      counted("mcp__claude_ai_Notion__search", false, 9, 1),
    ]);
    const groups = mcpGroups(servers, (server) => mcpRowUse(server, project, 0));
    expect(groups[1]?.servers.map((s) => s.label)).toEqual([
      "Notion",
      "Gmail",
      "Google Drive",
      "ClickUp",
    ]);
  });
});

describe("justUsed (decision 277)", () => {
  it("keeps a row lit for a few seconds after its last call ends, not while one runs", () => {
    const [server] = mcpServers(undefined, [call("mcp__codeforge__show_page")]);
    const ended = server?.calls.at(-1)?.endedAt ?? 0;
    expect(server && justUsed(server, ended)).toBe(true);
    expect(server && justUsed(server, ended + AFTERGLOW_MS - 1)).toBe(true);
    expect(server && justUsed(server, ended + AFTERGLOW_MS)).toBe(false);
    const [busy] = mcpServers(undefined, [call("mcp__codeforge__show_page", "running")]);
    expect(busy && justUsed(busy, Date.now())).toBe(false);
  });
});
