import { MODULE_DATA_LIMIT, MODULE_ICONS, MODULE_READS } from "@codeforge/contracts";

/**
 * How to write a board module, returned by `get_module` when an agent asks (decision 319). It is
 * not in the tool list: agents pay for that on every turn, and for this only when they make one.
 */
export const MODULE_GUIDE = `A board module is one self-contained HTML document the user places in a tile of their board. It runs in a sandboxed frame: https scripts and styles load; fetch, XHR and WebSockets do not.

Layout: fill the tile. Use html, body { height: 100%; margin: 0 } and no vh units; the user resizes the tile. Sizes are cells of a 12 × 12 board (w and h, 1–12); the default is 3 × 6.

Colours: follow the app's theme in light and dark with these CSS variables: --bg, --card, --card-border, --text, --text-muted, --accent.

Reading from the app goes through window.codeforge, and only for the reads listed in save_module's reads (others are refused):
  await codeforge.read("thread")   // { title, status, model, account, branch, context, lastActivityAt }
  codeforge.on("thread", (t) => …)  // called again whenever it changes
  await codeforge.read("changes")  // the thread's git status: branch, changed files
  await codeforge.read("files", { dir: "src" })        // a folder's entries
  await codeforge.read("file", { path: "README.md" })  // a text file
  await codeforge.read("pullRequest")  // the pull request of the thread's branch, if any
  await codeforge.read("usage")    // today's tokens and cost
Each returns a promise that rejects with a message when the app refuses or cannot answer.

The module's own data, kept by CodeForge for every device (strings, at most ${MODULE_DATA_LIMIT / 1024} KB in all):
  await codeforge.data.get()        // { key: value, … }
  await codeforge.data.get("note")  // a value or null
  await codeforge.data.set("note", "text")   // null deletes the key

Icons: ${MODULE_ICONS.join(", ")}.
Reads: ${MODULE_READS.join(", ")}.
Saving again with the module's id replaces it wherever it is shown; omitted fields keep their values.`;
