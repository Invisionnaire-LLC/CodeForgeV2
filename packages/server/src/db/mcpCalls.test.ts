import { DatabaseSync } from "node:sqlite";
import type { ProjectId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { migrate } from "./migrations.ts";
import { createStore } from "./store.ts";

/** A database with two projects, a Claude and a Codex thread, and tool calls in each. */
async function seeded() {
  const db = new DatabaseSync(":memory:");
  await migrate(db);
  for (const id of ["p1", "p2"]) {
    db.prepare(
      "INSERT INTO projects (id, name, root_path, root_key, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 0, 0)",
    ).run(id, id, `/${id}`, `/${id}`);
  }
  db.prepare(
    "INSERT INTO provider_instances (id, kind, label, enabled, available, auth_state, capabilities, sort_order) VALUES ('codex-1', 'codex', 'Codex', 1, 1, 'ok', '{}', 0)",
  ).run();
  const threads = [
    ["t1", "p1", "claude-1"],
    ["t2", "p1", "codex-1"],
    ["t3", "p2", "claude-1"],
  ];
  for (const [id, project, instance] of threads) {
    db.prepare(
      "INSERT INTO threads (id, project_id, title, instance_id, runtime_mode, interaction_mode, status, pinned, last_activity_at, created_at, updated_at) VALUES (?, ?, 't', ?, 'supervised', 'default', 'idle', 0, 0, 0, 0)",
    ).run(id ?? "", project ?? "", instance ?? "");
    db.prepare(
      "INSERT INTO runs (id, thread_id, ordinal, author, status, attempt, created_at) VALUES (?, ?, 1, 'user', 'done', 1, 0)",
    ).run(`r-${id}`, id ?? "");
  }
  let sequence = 0;
  const call = (thread: string, name: string, status = "done", kind = "tool-call") => {
    sequence += 1;
    db.prepare(
      "INSERT INTO items (id, thread_id, run_id, sequence, kind, status, started_at, payload) VALUES (?, ?, ?, ?, ?, ?, 0, ?)",
    ).run(`i${sequence}`, thread, `r-${thread}`, sequence, kind, status, JSON.stringify({ name }));
  };
  call("t1", "mcp__claude_ai_Gmail__search_threads");
  call("t1", "mcp__claude_ai_Gmail__search_threads", "failed");
  call("t1", "mcp__codeforge__show_page");
  call("t1", "Bash");
  // On a Claude thread a `server: tool` name is not an MCP call; on a Codex thread it is.
  call("t1", "Fetch: https://example.com");
  call("t2", "figma: get_screenshot");
  call("t1", "mcp__claude_ai_Gmail__x", "done", "command");
  call("t3", "mcp__codeforge__set_theme");
  return createStore(db, db);
}

describe("mcpCalls (decision 276)", () => {
  it("counts a project's MCP calls by name, most first, with their failures", async () => {
    const store = await seeded();
    expect(store.mcpCalls("p1" as ProjectId)).toEqual([
      { name: "mcp__claude_ai_Gmail__search_threads", codex: false, count: 2, failed: 1 },
      { name: "figma: get_screenshot", codex: true, count: 1, failed: 0 },
      { name: "mcp__codeforge__show_page", codex: false, count: 1, failed: 0 },
    ]);
    expect(store.mcpCalls("p2" as ProjectId).map((c) => c.name)).toEqual([
      "mcp__codeforge__set_theme",
    ]);
  });
});
