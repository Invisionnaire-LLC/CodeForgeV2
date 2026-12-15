// A stand-in for `codex app-server`, for tests and hand checks: newline-delimited JSON-RPC on
// stdio. A message that names a JSON file makes a turn of the items in it, each sent as started
// and completed; any other message is answered with one line.
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
let turns = 0;

const RESULTS = {
  initialize: () => ({ userAgent: "codex/0.177.0" }),
  "account/read": () => ({ account: { type: "fake", email: null }, requiresOpenaiAuth: false }),
  "model/list": () => ({ data: [], nextCursor: null }),
  "thread/start": () => ({ thread: { id: "fake-thread" } }),
  "thread/resume": () => ({ thread: { id: "fake-thread" } }),
};

function itemsFor(text) {
  try {
    return JSON.parse(readFileSync(text.trim(), "utf8"));
  } catch {
    return [{ type: "agentMessage", id: "said", text: "Hello from the stand-in." }];
  }
}

createInterface({ input: process.stdin })
  .on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    if (id === undefined) return;
    if (method !== "turn/start") {
      send({ id, result: RESULTS[method]?.() ?? {} });
      return;
    }
    turns += 1;
    const turn = { id: `turn-${turns}` };
    const threadId = params.threadId;
    send({ id, result: { turn } });
    send({ method: "turn/started", params: { threadId, turn } });
    const text = params.input.find((part) => part.type === "text")?.text ?? "";
    for (const item of itemsFor(text)) {
      const named = { ...item, id: `${turn.id}-${item.id}` };
      const at = { threadId, turnId: turn.id, item: named };
      const opened = item.status ? { ...named, status: "inProgress" } : named;
      send({ method: "item/started", params: { ...at, item: opened } });
      send({ method: "item/completed", params: at });
    }
    send({
      method: "turn/completed",
      params: { threadId, turn: { ...turn, status: "completed" } },
    });
  })
  .on("close", () => process.exit(0));
