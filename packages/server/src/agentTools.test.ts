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

/** Pages kept in memory, as the page store keeps them on disk. */
const saved: string[] = [];
const pages = {
  async save(html: string) {
    if (html.trim() === "") throw new Error("The page is empty.");
    saved.push(html);
    return { page: "a".repeat(64), bytes: Buffer.byteLength(html) };
  },
};

async function setup() {
  saved.length = 0;
  const h = await createHarness();
  tools = createAgentTools({
    engine: h.engine,
    ids: h.ids,
    logger: noopLogger,
    themes: () => h.store.read.themes(),
    pages,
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
    expect(server.tools).toEqual(["open_preview", "rename_thread", "set_theme", "show_page"]);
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
      body: {
        id: 1,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          // Shell commands come in one-line bash blocks, which get a Run button (decision 307).
          instructions: expect.stringContaining("```bash block"),
        },
      },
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

  it("a page an agent shows becomes an item in the thread (decision 238)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = (args: Record<string, unknown>) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "show_page", arguments: args }),
        server.headers,
      );
    const html = "<h1>Sales</h1><script>draw()</script>";
    // A page hangs on a run, as it does while an agent is working.
    expect((await call({ html, title: "Sales" })).body).toMatchObject({
      result: { isError: true },
    });
    h.send(threadId, "chart the sales");
    expect((await call({ html, title: "  Sales by month  " })).body).toMatchObject({
      result: { content: [{ type: "text" }] },
    });
    expect(saved.at(-1)).toBe(html);
    const item = h.sqlite
      .prepare("SELECT status, payload FROM items WHERE thread_id = ? AND kind = 'page'")
      .get(threadId as ThreadId);
    expect(item?.status).toBe("done");
    expect(JSON.parse(String(item?.payload))).toEqual({
      page: "a".repeat(64),
      title: "Sales by month",
      bytes: Buffer.byteLength(html),
    });
    // No title is a page without one; no HTML is an error the agent can read.
    expect((await call({ html })).body).toMatchObject({ result: { content: [{ type: "text" }] } });
    const empty = await call({ title: "Nothing" });
    expect(empty.body).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(empty.body)).toContain("empty");
  });

  it("takes a page of a few hundred kilobytes, and refuses a request far past that", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    h.send(threadId, "a big page");
    const call = (html: string) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "show_page", arguments: { html, title: "Big" } }),
        server.headers,
      );
    expect((await call("x".repeat(300 * 1024))).body).toMatchObject({
      result: { content: [{ type: "text" }] },
    });
    expect((await call("x".repeat(700 * 1024))).status).toBe(413);
  });

  it("the text injected into every agent session stays within its budget (12)", () => {
    // Instructions, tool names, descriptions and schemas, as agents receive them. Growth needs a
    // reviewed bump here and in notes/budgets.md: agents pay for it on every turn.
    const injected = Buffer.byteLength(
      JSON.stringify({ instructions: INSTRUCTIONS, tools: TOOLS }),
    );
    // 1 KB until `show_page` (decision 238), which has to say what a page may do; 1,417 B since
    // the instructions ask for bash-tagged commands (decisions 307, 308).
    expect(injected).toBeLessThanOrEqual(1536);
  });
});
