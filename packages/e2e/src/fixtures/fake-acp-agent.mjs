// A minimal Agent Client Protocol agent over stdio, for tests and hand checks (M8). It echoes
// prompts, asks permission when a prompt says "permission", offers two models and two modes,
// says its mode when a prompt asks "which mode", and shows a page through CodeForge's own tool
// when a prompt says "show a page".
import { createInterface } from "node:readline";

if (process.argv.includes("--login")) {
  process.stdout.write(`Signed in (FAKE_LOGIN=${process.env.FAKE_LOGIN ?? ""}).\n`);
  process.exit(0);
}

let sessions = 0;
let nextId = 1000;
const waiting = new Map();
let model = "fast";
let mode = "ask";
/** The HTTP tool servers each session was given (CodeForge's own, for its thread). */
const toolServers = new Map();

const PAGE = `<h2>Sales by month</h2>
<div id="bars" style="display:flex;align-items:flex-end;gap:8px;height:120px"></div>
<p style="color:var(--text-muted)">Drawn by the page's own script, in the theme's colours.</p>
<script>
  for (const value of [3, 5, 4, 8, 6, 9]) {
    const bar = document.createElement("div");
    bar.style.cssText = "flex:1;border-radius:4px;background:var(--accent);height:" + value * 12 + "px";
    document.getElementById("bars").append(bar);
  }
</script>`;

/** A board module that reads its thread and keeps a note of its own (decision 319). */
const MODULE_PAGE = `<style>html,body{height:100%;box-sizing:border-box}</style>
<div style="height:100%;display:flex;flex-direction:column;gap:6px">
<strong id="title">…</strong>
<span id="status" style="color:var(--text-muted)"></span>
<textarea id="note" placeholder="A note"
  style="flex:1;background:var(--card);color:var(--text);border:1px solid var(--card-border);border-radius:8px;padding:6px"></textarea>
</div>
<script>
  codeforge.on("thread", (t) => {
    document.getElementById("title").textContent = t.title;
    document.getElementById("status").textContent = t.status;
  });
  const note = document.getElementById("note");
  codeforge.data.get("note").then((value) => { note.value = value ?? ""; });
  note.addEventListener("input", () => codeforge.data.set("note", note.value));
</script>`;

/** One artifact of each kind (decision 360). */
const ARTIFACTS = {
  document: {
    title: "Opening proposal",
    format: "markdown",
    content: `# Corner Coffee: opening proposal

Open a small coffee shop with a short menu and online ordering.

## Opening plan

1. Fit out the shop
2. Train the team
3. Open to everyone

| Item | Cost |
| --- | ---: |
| Equipment | $18,000 |
| Fit-out | $12,000 |
`,
  },
  sheet: {
    title: "Budget",
    format: "csv",
    content: `=== Corner budget ===
Item,Quantity,Price,Total
Espresso machine,1,"$9,500",=B2*C2
Grinder,2,"$1,200",=B3*C3
Tables,8,$150,=B4*C4
Total,,,=SUM(D2:D4)
=== Months ===
Month,Income,Costs,Profit
January,8200,9100,=B2-C2
February,9400,9000,=B3-C3
March,11800,9200,=B4-C4
Average,"=ROUND(AVERAGE(B2:B4),0)","=ROUND(AVERAGE(C2:C4),0)",=SUM(D2:D4)
`,
  },
  website: {
    title: "Coffee shop",
    format: "html",
    content: `<style>body{padding:0;font-family:Georgia,serif;background:#fffaf3;color:#2b211b}
header{padding:72px 48px;background:#2a1a12;color:#fff3e2}h1{font-size:46px;margin:0 0 8px}
ul{padding:32px 48px;margin:0}li{display:flex;justify-content:space-between;padding:11px 0}</style>
<header><h1>Corner Coffee</h1>Fresh coffee, every morning.</header>
<ul><li>Espresso<b>$3</b></li><li>Flat white<b>$4.50</b></li><li>Cold brew<b>$5</b></li></ul>`,
  },
};

/** One MCP call to the session's first tool server, as a real agent's client makes it. */
async function callTool(sessionId, name, args) {
  const server = toolServers.get(sessionId)?.[0];
  if (!server) return "no tool server";
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...Object.fromEntries((server.headers ?? []).map((h) => [h.name, h.value])),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: nextId++,
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const body = await response.json();
  return body.result?.content?.[0]?.text ?? JSON.stringify(body);
}

const send = (message) =>
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const update = (sessionId, u) =>
  send({ method: "session/update", params: { sessionId, update: u } });
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });

const configOptions = () => [
  {
    id: "model",
    name: "Model",
    category: "model",
    type: "select",
    currentValue: model,
    options: [
      { value: "fast", name: "Fast model" },
      { value: "smart", name: "Smart model" },
    ],
  },
  {
    id: "mode",
    name: "Mode",
    category: "mode",
    type: "select",
    currentValue: mode,
    options: [
      { value: "ask", name: "Ask first", description: "Asks before changing anything" },
      { value: "auto", name: "Automatic" },
    ],
  },
];

async function prompt({ sessionId, prompt: blocks }) {
  const text = blocks.map((b) => b.text ?? "").join(" ");
  if (/\bwhich mode\b/i.test(text)) {
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: `mode: ${mode}` },
    });
    return { stopReason: "end_turn" };
  }
  // "make a document", "make a sheet", "make a website": an artifact, and a new version when the
  // thread already has one of that title (decision 360).
  const kind = text.match(/make a (document|sheet|website)/i)?.[1]?.toLowerCase();
  if (kind) {
    const { title, format, content } = ARTIFACTS[kind];
    const list = await callTool(sessionId, "get_artifact", {});
    const id = list
      .split("\n")
      .find((line) => line.includes(` ${title} (`))
      ?.split(" ")[1];
    const said = await callTool(sessionId, "save_artifact", {
      title,
      format,
      content: id ? content.replace("Corner", "Harbour") : content,
      ...(id ? { id } : {}),
    });
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: said },
    });
    return { stopReason: "end_turn" };
  }
  if (/show a page/i.test(text)) {
    const said = await callTool(sessionId, "show_page", { html: PAGE, title: "Sales by month" });
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: said },
    });
    // And a board module the user can place (decision 319).
    const saved = await callTool(sessionId, "save_module", {
      name: "Thread notes",
      html: MODULE_PAGE,
      icon: "notes",
      uses: ["thread", "feed", "act", "write", "run", "network"],
    });
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: ` ${saved}` },
    });
    return { stopReason: "end_turn" };
  }
  if (/permission/i.test(text)) {
    update(sessionId, {
      sessionUpdate: "tool_call",
      toolCallId: "t1",
      title: "touch notes.txt",
      kind: "execute",
      status: "pending",
    });
    const answer = await ask("session/request_permission", {
      sessionId,
      toolCall: { toolCallId: "t1" },
      options: [
        { optionId: "allow", name: "Allow once", kind: "allow_once" },
        { optionId: "deny", name: "Reject", kind: "reject_once" },
      ],
    });
    const allowed = answer?.outcome?.optionId === "allow";
    update(sessionId, {
      sessionUpdate: "tool_call_update",
      toolCallId: "t1",
      status: allowed ? "completed" : "failed",
      content: [
        { type: "content", content: { type: "text", text: allowed ? "done" : "rejected" } },
      ],
    });
    update(sessionId, {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text: allowed ? "Allowed." : "Denied." },
    });
    return { stopReason: "end_turn" };
  }
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: "echo " },
  });
  update(sessionId, {
    sessionUpdate: "agent_message_chunk",
    content: { type: "text", text: `(${model}): ${text}` },
  });
  return { stopReason: "end_turn" };
}

const methods = {
  initialize: () => ({
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      promptCapabilities: { image: false },
      mcpCapabilities: { http: true },
    },
    agentInfo: { name: "fake-acp", title: "Fake ACP agent", version: "0.1.0" },
    authMethods: [
      {
        id: "terminal-login",
        name: "Log in from the terminal",
        type: "terminal",
        args: ["--login"],
        env: { FAKE_LOGIN: "1", PATH: "/not/yours" },
      },
    ],
  }),
  "session/new": ({ mcpServers }) => {
    sessions += 1;
    toolServers.set(`fake-${sessions}`, mcpServers ?? []);
    return { sessionId: `fake-${sessions}`, configOptions: configOptions() };
  },
  "session/load": ({ sessionId, mcpServers }) => {
    toolServers.set(sessionId, mcpServers ?? []);
    return { configOptions: configOptions() };
  },
  "session/set_config_option": ({ configId, value }) => {
    if (configId === "mode") mode = value;
    else model = value;
    return { configOptions: configOptions() };
  },
  "session/prompt": prompt,
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  if (!line.trim()) return;
  const message = JSON.parse(line);
  if (message.method === undefined) {
    waiting.get(message.id)?.(message.result);
    waiting.delete(message.id);
    return;
  }
  if (message.id === undefined) return; // notifications: session/cancel
  const handler = methods[message.method];
  if (!handler) {
    send({ id: message.id, error: { code: -32601, message: `no ${message.method}` } });
    return;
  }
  send({ id: message.id, result: await handler(message.params ?? {}) });
});
