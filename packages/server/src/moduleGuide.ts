import {
  FILE_WRITE_LIMIT,
  MODULE_DATA_LIMIT,
  MODULE_ICONS,
  MODULE_POWERS,
  MODULE_READS,
} from "@codeforge/contracts";

/**
 * How to write a board module, returned by `get_module` when an agent asks (decisions 319, 323).
 * It is not in the tool list: agents pay for that on every turn, and for this only when they make
 * one.
 */
export const MODULE_GUIDE = `A board module is one self-contained HTML document (up to 384 KB) the user places in a tile of their board, in any thread. It runs in a sandboxed frame with an origin of its own. Build whatever the user asks for: dashboards, games, tools, visualisations, live views of the agent. If a module needs something below, put it in uses; do not tell the user it is impossible.

Layout: fill the tile. Use html, body { height: 100%; margin: 0 } and no vh units; the user resizes the tile. Sizes are cells of a 12 × 12 board (w and h, 1–12); the default is 3 × 6. Canvas, WebGL, Web Audio, requestAnimationFrame and keyboard input work.

Colours: follow the app's theme in light and dark with these CSS variables: --bg, --card, --card-border, --text, --text-muted, --accent, --danger, --warning, --success; also --font-ui, --font-code, --radius, --code-bg and --syntax-keyword, --syntax-string and the other --syntax-* colours.

Everything below goes through window.codeforge and works only when its name is in save_module's uses (others are refused). The act, write and run powers start switched off: the user turns each on in Arrange → Your modules, so after saving tell the user which to switch on (again after each new page). Each call returns a promise that rejects with a message when the app refuses or cannot answer. Some calls also need the device to have a scope (run, files-write, terminal); the error says so.

Reads (uses: ${MODULE_READS.join(", ")}):
  await codeforge.read("thread")   // { title, status, model, account, branch, context, lastActivityAt }
  codeforge.on("thread", (t) => …) // called now and whenever it changes
  await codeforge.read("changes")  // git status: branch, changed files
  await codeforge.read("files", { dir: "src" })        // entries: name, path, kind, size
  await codeforge.read("file", { path: "README.md" })  // { kind: "text", text } or { kind: "binary", size }
  await codeforge.read("image", { path: "art/hero.png" })  // a data: URL for <img> or a canvas
  await codeforge.read("pullRequest")  // the pull request of the thread's branch, if any
  await codeforge.read("usage")    // today's tokens and cost, all accounts
  await codeforge.read("limits")   // the thread's account's usage windows: [{ id, windowMinutes, usedPercent, exceeded, resetAt }]
  codeforge.on("limits", (l) => …)

feed: follow the agent live, as it works.
  codeforge.on("items", (items) => …)  // first every loaded item, then each item that changes
  codeforge.on("runs", (runs) => …)    // every run (a turn of the agent), whole, on each change
  codeforge.on("asks", (asks) => …)    // approvals and questions, whole, on each change
  await codeforge.read("items" | "runs" | "asks")
  An item is { id, runId, kind, status, startedAt, endedAt, parentItemId, payload }. status: running, done, failed, stopped. parentItemId is the subagent it belongs to. Kinds and payloads:
    command { command, description, output, exitCode (when known) }   file-change { changes: [{ path, kind, preview }] }
    tool-call { name, summary }   web-search { query }   web-fetch { url }   subagent { label, agentType, model, prompt, inputTokens, cachedTokens, outputTokens, contextUsed, contextWindow, toolUses, background, leftRunning, result, error } (all but label only when known)
    todo-list { entries: [{ text, state }] }   assistant-text { text }   reasoning-summary { text }
    usage { inputTokens, outputTokens, costUsd }   plan, compaction, notice, page, unknown
  Strings in payloads are cut to 8 KB. A run is { id, status, startedAt, endedAt, failure }; status: queued, starting, running, waiting, completed, failed, interrupted. An ask is { id, runId, kind, prompt, detail: { toolName, command, path, preview, agent (the subagent asking) }, options: [{ id, label, tone }], status }; kind: approval, question; status: open, answered, declined, withdrawn, dismissed.

act: do things in the thread, as the user would.
  await codeforge.send("text")        // sends a message to the agent (queued if it is busy)
  await codeforge.compose("text")     // adds text to the message box without sending it
  await codeforge.answer(askId, optionId)  // answers an open approval with one of its options
  await codeforge.stop()              // stops the running turn
  await codeforge.preview("http://localhost:5173")  // shows a page in the app's Preview

write: files in the thread's folder (not .git), folders made as needed, up to ${FILE_WRITE_LIMIT / 1024 / 1024} MB.
  await codeforge.write("data/balance.json", text)
  await codeforge.write("art/hero.png", base64, { base64: true })

run: a command in the thread's folder, in the user's shell, and its output.
  const { exitCode, stdout, stderr, timedOut } = await codeforge.run("sqlite3 -json app.db 'select * from users'", { timeoutMs: 30000 })
  timeoutMs is up to 120000 (default 30000); each stream keeps its first 1 MB.

network: the page may use fetch, XMLHttpRequest, WebSocket, EventSource and <iframe> to http and https addresses, and load scripts, styles, images and media from them. The page has no cookies: send any token yourself. Sites that refuse to be framed (YouTube, TikTok and Instagram pages) stay refused; use their APIs or embeds.

The module's own data, kept by CodeForge for every device (strings, at most ${MODULE_DATA_LIMIT / 1024} KB in all), with no uses needed:
  await codeforge.data.get()        // { key: value, … }
  await codeforge.data.get("note")  // a value or null
  await codeforge.data.set("note", "text")   // null deletes the key

Icons: ${MODULE_ICONS.join(", ")}.
Uses: ${[...MODULE_READS, ...MODULE_POWERS].join(", ")}.
Saving again with the module's id replaces it wherever it is shown; omitted fields keep their values. The user switches powers on and off in Your modules; the module list says which are off.`;
