import { createHash } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import type { ThreadId } from "@codeforge/contracts";
import { noopLogger } from "@codeforge/shared";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AgentTools,
  createAgentTools,
  INSTRUCTIONS,
  SPAWN_LIMIT,
  TOOLS,
} from "./agentTools.ts";
import { createHarness } from "./testing/harness.ts";
import { createThemeFonts } from "./themeFonts.ts";

let tools: AgentTools | null = null;
let clock = 1_000_000;
afterEach(async () => {
  await tools?.close();
  tools = null;
});

/** Pages kept in memory, as the page store keeps them on disk. */
const saved: string[] = [];
const kept = new Map<string, string>();
const pages = {
  async save(html: string) {
    if (html.trim() === "") throw new Error("The page is empty.");
    saved.push(html);
    // show_page's tests name the page by a fixed hash; modules and artifacts need each page's own.
    const page = /module|artifact/.test(html)
      ? createHash("sha256").update(html).digest("hex")
      : "a".repeat(64);
    kept.set(page, html);
    return { page, bytes: Buffer.byteLength(html) };
  },
  async read(page: string) {
    return kept.get(page) ?? null;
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
    themeFonts: createThemeFonts({ dataDir: await mkdtemp(path.join(tmpdir(), "cf-fonts-")) }),
    modules: () => h.store.read.customModules(),
    module: (id) => h.store.read.customModule(id),
    pages,
    artifactItems: (id) => h.store.artifactItems(id),
    thread: (id) => h.store.read.thread(id),
    now: () => clock,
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
    expect(server.tools).toEqual([
      "open_preview",
      "rename_thread",
      "set_theme",
      "show_page",
      "save_artifact",
      "get_artifact",
      "save_module",
      "get_module",
      "start_thread",
    ]);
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

  it("an agent installs a theme it wrote as JSON and suggests it; help gives the format (decision 368)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    h.send(threadId, "hello");
    const call = (theme: string) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "set_theme", arguments: { theme } }),
        server.headers,
      );
    expect(JSON.stringify((await call("help")).body)).toContain("data-cf=composer");
    const base = {
      bg: "#05060b",
      card: "#090c14",
      "card-border": "#1a2b40",
      text: "#d6f7ff",
      "text-muted": "#7d9ab3",
      hover: "#0f1724",
      active: "#16233a",
      accent: "#00e5ff",
      "accent-text": "#00141a",
      "user-bubble": "#111a2c",
      danger: "#ff3d6e",
      "danger-soft": "#2b0c17",
      warning: "#ffd319",
      success: "#2bff88",
      idle: "#5c7189",
      focus: "#ff2bd6",
    };
    const missing = await call(JSON.stringify({ name: "Half", dark: { bg: "#000000" } }));
    expect(missing.body).toMatchObject({ result: { isError: true } });
    const saved = await call(
      JSON.stringify({
        name: "Neon Night",
        dark: { ...base, "syntax-keyword": "#ff2bd6" },
        style: { radius: 2, canvas: "grid" },
        customCss: "[data-cf=brand] { color: var(--accent) }",
      }),
    );
    expect(saved.body).toMatchObject({ result: { content: [{ type: "text" }] } });
    expect(h.store.read.themes().find((th) => th.id === "neon-night")).toMatchObject({
      name: "Neon Night",
      light: null,
      dark: { "syntax-keyword": "#ff2bd6" },
      style: { radius: 2, canvas: "grid" },
    });
    const notice = h.sqlite
      .prepare(
        "SELECT payload FROM items WHERE thread_id = ? AND kind = 'notice' ORDER BY sequence DESC LIMIT 1",
      )
      .get(threadId as ThreadId);
    expect(JSON.parse(String(notice?.payload))).toMatchObject({
      params: { themeId: "neon-night", theme: "Neon Night" },
    });
    // A theme named like a built-in one is saved beside it, not over it.
    await call(JSON.stringify({ name: "Cyber", dark: base }));
    expect(h.store.read.themes().some((th) => th.id === "cyber-custom")).toBe(true);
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

  it("an agent starts threads beside its own, which cannot start more (decision 381)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const start = (url: string, headers: Record<string, string>, args: Record<string, unknown>) =>
      post(url, rpc(1, "tools/call", { name: "start_thread", arguments: args }), headers);

    const started = await start(server.url, server.headers, {
      title: "  Write the README  ",
      prompt: "Write a README for this project.",
    });
    expect(started.body).toMatchObject({ result: { content: [{ type: "text" }] } });
    const text = (started.body as { result: { content: { text: string }[] } }).result.content[0]
      ?.text;
    const childId = text?.match(/thr_[0-9a-f-]+/)?.[0] as ThreadId;
    const parent = h.store.read.thread(threadId);
    const child = h.store.read.thread(childId);
    expect(child).toMatchObject({
      projectId: parent?.projectId,
      instanceId: parent?.instanceId,
      parentThreadId: threadId,
      title: "Write the README",
      // A worktree of its own, so threads started together do not edit one folder.
      worktree: { branch: expect.stringMatching(/^codeforge\//) },
    });
    // The prompt went in as its first message.
    const runs = h.store.read.runsOf(childId);
    expect(runs).toHaveLength(1);
    const message = h.sqlite
      .prepare("SELECT text FROM messages WHERE run_id = ?")
      .get(runs[0]?.id as string);
    expect(message?.text).toBe("Write a README for this project.");

    // The child thread has no start_thread, and calling it anyway is refused.
    const childServer = tools.forThread(childId);
    if (!childServer) throw new Error("no tool server");
    expect(childServer.tools).not.toContain("start_thread");
    const nested = await start(childServer.url, childServer.headers, {
      title: "More",
      prompt: "Go on.",
    });
    expect(nested.body).toMatchObject({ error: { code: -32602 } });

    // No prompt is an error the agent can read; past the limit, the rest are refused.
    const empty = await start(server.url, server.headers, { title: "Nothing", prompt: " " });
    expect(empty.body).toMatchObject({ result: { isError: true } });
    for (let i = 1; i < SPAWN_LIMIT; i++) {
      const more = await start(server.url, server.headers, { title: `T${i}`, prompt: "Do it." });
      expect(more.body).not.toMatchObject({ result: { isError: true } });
    }
    const over = await start(server.url, server.headers, { title: "One more", prompt: "Do it." });
    expect(over.body).toMatchObject({ result: { isError: true } });
    clock += 11 * 60_000;
    const later = await start(server.url, server.headers, { title: "Later", prompt: "Do it." });
    expect(later.body).not.toMatchObject({ result: { isError: true } });
  });

  it("asks agents to write at major steps, not before each one (decision 362)", () => {
    expect(INSTRUCTIONS).toMatch(/only when a major part starts/);
  });

  it("the text injected into every agent session stays within its budget (12)", () => {
    // Instructions, tool names, descriptions and schemas, as agents receive them. Growth needs a
    // reviewed bump here and in notes/budgets.md: agents pay for it on every turn.
    const injected = Buffer.byteLength(
      JSON.stringify({ instructions: INSTRUCTIONS, tools: TOOLS }),
    );
    // 1 KB until `show_page` (decision 238), which has to say what a page may do; 1.5 KB once
    // the instructions asked for bash-tagged commands (decisions 307, 308); 2 KB for
    // `save_module` and `get_module` (decision 319), whose guide is sent only when asked for;
    // 3 KB for `save_artifact` and `get_artifact` (decision 360); 3.5 KB for `start_thread`
    // (decision 381).
    expect(injected).toBeLessThanOrEqual(3584);
  });

  it("an agent makes an artifact, reads it back and saves versions of it (decision 360)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = async (name: string, args: Record<string, unknown>) => {
      const { body } = await post(
        server.url,
        rpc(1, "tools/call", { name, arguments: args }),
        server.headers,
      );
      const { result } = body as { result: { isError?: boolean; content: { text: string }[] } };
      return { error: result.isError === true, text: result.content[0]?.text ?? "" };
    };
    const one = { title: " Plan ", format: "markdown", content: "# artifact one" };
    // It hangs on a turn, as a page does.
    expect((await call("save_artifact", one)).error).toBe(true);
    h.send(threadId, "write a plan");
    expect((await call("get_artifact", {})).text).toBe("No artifacts in this thread yet.");
    const made = await call("save_artifact", one);
    const id = made.text.match(/art_[0-9a-f-]+/)?.[0];
    expect(made).toMatchObject({ error: false, text: expect.stringContaining("version 1") });
    const again = await call("save_artifact", { ...one, id, content: "# artifact two" });
    expect(again.text).toContain(`${id}, version 2`);
    expect((await call("get_artifact", {})).text).toBe(`- ${id} Plan (markdown, version 2)`);
    expect((await call("get_artifact", { id })).text).toBe("# artifact two");
    const items = h.store.artifactItems(threadId);
    expect(items.map((i) => JSON.parse(i.payload))).toMatchObject([
      { artifact: id, version: 1, format: "markdown", title: "Plan" },
      { artifact: id, version: 2 },
    ]);

    // What the agent got wrong is said, and nothing is saved.
    expect(await call("save_artifact", { ...one, title: " " })).toMatchObject({ error: true });
    expect(await call("save_artifact", { ...one, format: "docx" })).toMatchObject({ error: true });
    expect(await call("save_artifact", { ...one, content: "" })).toMatchObject({ error: true });
    expect(await call("save_artifact", { ...one, id: "art_nope" })).toMatchObject({ error: true });
    expect(h.store.artifactItems(threadId)).toHaveLength(2);

    // Another thread neither reads nor changes it.
    const other = await h.thread(await h.project("/work/other"));
    h.send(other, "hello");
    const elsewhere = tools.forThread(other);
    if (!elsewhere) throw new Error("no tool server");
    const refused = await post(
      elsewhere.url,
      rpc(1, "tools/call", { name: "get_artifact", arguments: { id } }),
      elsewhere.headers,
    );
    expect(refused.body).toMatchObject({ result: { isError: true } });
  });

  it("an agent saves a board module, and saving it again with its id replaces the page (decision 319)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = (args: Record<string, unknown>) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "save_module", arguments: args }),
        server.headers,
      );
    const first = await call({ name: "Weather", html: "<p>module one</p>" });
    const [module] = h.store.read.customModules();
    if (!module) throw new Error("nothing saved");
    expect(module).toMatchObject({
      name: "Weather",
      icon: "box",
      size: { w: 3, h: 6 },
      min: { w: 2, h: 2 },
      reads: [],
      threadId,
    });
    expect(JSON.stringify(first.body)).toContain(module.id);
    await call({ id: module.id, name: "Weather", html: "<p>module two</p>", icon: "globe" });
    const again = h.store.read.customModule(module.id);
    expect(again?.page).not.toBe(module.page);
    expect(again?.icon).toBe("globe");
    expect(h.store.read.customModules()).toHaveLength(1);
    // Omitted fields keep what was saved.
    await call({ id: module.id, name: "Weather", html: "<p>module three</p>" });
    expect(h.store.read.customModule(module.id)?.icon).toBe("globe");
  });

  it("save_module takes reads and powers in one list, and keeps what the user switched off (decision 323)", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = (name: string, args: Record<string, unknown>) =>
      post(server.url, rpc(1, "tools/call", { name, arguments: args }), server.headers);
    await call("save_module", {
      name: "Mission Control",
      html: "<p>module mc</p>",
      uses: ["thread", "feed", "act", "network", "feed"],
    });
    const [module] = h.store.read.customModules();
    if (!module) throw new Error("nothing saved");
    expect(module).toMatchObject({
      reads: ["thread"],
      powers: ["feed", "act", "network"],
      // Acting waits for the user's grant; seeing the agent work and the network do not.
      off: ["act"],
    });
    h.client({
      type: "module.setPower",
      payload: { moduleId: module.id, power: "act", on: true },
    });
    h.client({
      type: "module.setPower",
      payload: { moduleId: module.id, power: "network", on: false },
    });
    await call("save_module", {
      id: module.id,
      name: "Mission Control",
      html: "<p>module mc 2</p>",
    });
    expect(h.store.read.customModule(module.id)).toMatchObject({
      reads: ["thread"],
      powers: ["feed", "act", "network"],
      // A new page needs the user's grant again; what they switched off stays off.
      off: ["act", "network"],
    });
    const list = JSON.stringify((await call("get_module", {})).body);
    expect(list).toContain("off: act, network");
    expect(list).toContain("codeforge.run");
  });

  it("a bad module is an error the agent can read, and nothing is saved", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = (args: Record<string, unknown>) =>
      post(
        server.url,
        rpc(1, "tools/call", { name: "save_module", arguments: args }),
        server.headers,
      );
    const html = "<p>module</p>";
    for (const args of [
      { name: "x", html, icon: "nope" },
      { name: "x", html, reads: ["secrets"] },
      { name: "x", html, uses: ["root"] },
      { name: "x", html, uses: "feed" },
      { name: "x", html, w: 13 },
      { name: "x", html, id: "mod_unknown" },
      { name: "x", html: "" },
      { name: "", html },
    ]) {
      expect((await call(args)).body, JSON.stringify(args)).toMatchObject({
        result: { isError: true },
      });
    }
    expect(h.store.read.customModules()).toEqual([]);
  });

  it("get_module gives the guide and the list, or one module's page", async () => {
    const { h, tools, threadId } = await setup();
    const server = tools.forThread(threadId);
    if (!server) throw new Error("no tool server");
    const call = (name: string, args: Record<string, unknown>) =>
      post(server.url, rpc(1, "tools/call", { name, arguments: args }), server.headers);
    await call("save_module", { name: "Notes", html: "<p>module notes</p>", reads: ["thread"] });
    const id = h.store.read.customModules()[0]?.id;
    const guide = JSON.stringify((await call("get_module", {})).body);
    expect(guide).toContain("codeforge.read");
    expect(guide).toContain("Notes");
    expect(JSON.stringify((await call("get_module", { id })).body)).toContain("module notes");
    expect((await call("get_module", { id: "mod_nope" })).body).toMatchObject({
      result: { isError: true },
    });
  });
});
