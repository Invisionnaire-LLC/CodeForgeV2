import { request } from "node:http";
import type { ThreadId } from "@codeforge/contracts";
import { noopLogger } from "@codeforge/shared";
import { afterEach, describe, expect, it } from "vitest";
import { type AgentTools, createAgentTools, INSTRUCTIONS, TOOLS } from "./agentTools.ts";
import { createHarness } from "./testing/harness.ts";

let tools: AgentTools | null = null;
afterEach(async () => {
  await tools?.close();
  tools = null;
});

async function setup() {
  const h = await createHarness();
  tools = createAgentTools({
    engine: h.engine,
    ids: h.ids,
    logger: noopLogger,
    themes: () => h.store.read.themes(),
  });
  await tools.listen();
  const threadId = await h.thread(await h.project());
  return { h, tools, threadId };
}

/** One HTTP request to the tool server, as an agent's MCP client sends it. */
function post(
  url: string,
  body: unknown,
  headers: Record<string, string> = {},
  method = "POST",
): Promise<{ status: number; body: unknown }> {
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method,
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : null });
        });
      },
    );
    req.on("error", reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const rpc = (id: number, method: string, params: unknown = {}) => ({
  jsonrpc: "2.0",
  id,
  method,
  params,
});

describe("CodeForge tools for agents (M8)", () => {
  it("speaks MCP over HTTP: initialize, the tool list, and a call that sets the preview", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    expect(server.tools).toEqual(["open_preview", "rename_thread", "set_theme"]);
    // The same thread keeps its token; another thread gets its own.
    expect(tools.forThread(threadId)?.headers).toEqual(server.headers);
    const other = await h.thread(await h.project("/work/other"));
    expect(tools.forThread(other)?.headers).not.toEqual(server.headers);

    const init = await post(
      server.url,
      rpc(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {} }),
      server.headers,
    );
    expect(init).toMatchObject({
      status: 200,
      body: { id: 1, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } },
    });
    const notified = await post(
      server.url,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      server.headers,
    );
    expect(notified.status).toBe(202);
    const list = await post(server.url, rpc(2, "tools/list"), server.headers);
    expect(list.body).toMatchObject({ result: { tools: TOOLS } });

    const opened = await post(
      server.url,
      rpc(3, "tools/call", { name: "open_preview", arguments: { url: "http://localhost:5173" } }),
      server.headers,
    );
    expect(opened.body).toMatchObject({ result: { content: [{ type: "text" }] } });
    expect((opened.body as { result: { isError?: boolean } }).result.isError).toBeUndefined();
    expect(h.store.read.thread(threadId)?.previewUrl).toBe("http://localhost:5173");

    const bad = await post(
      server.url,
      rpc(4, "tools/call", { name: "open_preview", arguments: { url: "file:///etc/passwd" } }),
      server.headers,
    );
    expect(bad.body).toMatchObject({ result: { isError: true } });
    expect(h.store.read.thread(threadId)?.previewUrl).toBe("http://localhost:5173");

    await post(
      server.url,
      rpc(5, "tools/call", { name: "rename_thread", arguments: { title: "Fix the login form" } }),
      server.headers,
    );
    expect(h.store.read.thread(threadId)?.title).toBe("Fix the login form");
    // The other thread was not touched.
    expect(h.store.read.thread(other)?.previewUrl).toBeNull();

    const unknown = await post(server.url, rpc(6, "resources/list"), server.headers);
    expect(unknown.body).toMatchObject({ error: { code: -32601 } });
  });

  it("refuses callers without the thread's token, web pages, other hosts and other methods", async () => {
    const { tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const list = rpc(1, "tools/list");
    expect((await post(server.url, list)).status).toBe(401);
    expect((await post(server.url, list, { authorization: "Bearer nope" })).status).toBe(401);
    // A page in a browser always sends Origin (DNS rebinding).
    expect(
      (await post(server.url, list, { ...server.headers, origin: "http://evil.example" })).status,
    ).toBe(403);
    expect(
      (await post(server.url, list, { ...server.headers, host: "evil.example:80" })).status,
    ).toBe(403);
    expect((await post(server.url, undefined, server.headers, "GET")).status).toBe(405);
    const batch = await post(server.url, [list], server.headers);
    expect(batch.status).toBe(400);
  });

  it("an agent's theme becomes a suggestion the user applies; unknown themes are listed", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    // Notices hang on a run, as they do while an agent is working.
    h.send(threadId, "hello");
    const call = (theme: string) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "set_theme", arguments: { theme } }),
        server.headers,
      );
    const unknown = await call("neon");
    expect(unknown.body).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(unknown.body)).toContain("system, light, dark");
    expect((await call("dark")).body).toMatchObject({ result: { content: [{ type: "text" }] } });
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId as ThreadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({
      textKey: "notice.themeSuggested",
      action: "apply-theme",
      params: { themeId: "dark" },
    });
  });

  it("the text injected into every agent session stays within its budget (12)", () => {
    // Instructions, tool names, descriptions and schemas, as agents receive them. Growth needs a
    // reviewed bump here and in notes/budgets.md: agents pay for it on every turn.
    const injected = Buffer.byteLength(
      JSON.stringify({ instructions: INSTRUCTIONS, tools: TOOLS }),
    );
    expect(injected).toBeLessThanOrEqual(1024);
  });
});
