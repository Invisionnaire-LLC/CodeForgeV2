import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createUsageHistory, HISTORY_DAYS } from "./history.ts";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 8, 15);
const iso = (at: number) => new Date(at).toISOString();
const message = (id: string, output: number, at = now - DAY, session = "s1") =>
  JSON.stringify({
    type: "assistant",
    timestamp: iso(at),
    sessionId: session,
    requestId: `req_${id}`,
    message: { id, model: "claude-opus-5-5", usage: { input_tokens: 10, output_tokens: output } },
  });
const lines = (...entries: string[]) => `${entries.join("\n")}\n`;

function home() {
  const dir = mkdtempSync(path.join(tmpdir(), "history-"));
  const write = (relative: string, text: string, changedAt = now) => {
    const file = path.join(dir, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, new Date(changedAt), new Date(changedAt));
    return file;
  };
  return { dir, write };
}

describe("reading the CLIs' session histories (decision 230)", () => {
  it("reads every transcript under a home, each request once", async () => {
    const { dir, write } = home();
    write(
      "projects/app/one.jsonl",
      lines(
        JSON.stringify({ type: "user", message: { content: 'the word "usage" in passing' } }),
        // Written once per content block, growing as it streamed.
        message("m1", 5),
        message("m1", 80),
        "{ not json",
        message("m2", 7),
      ),
    );
    // A resumed session starts with a copy of its parent's lines.
    write("projects/app/two/subagents/a.jsonl", lines(message("m1", 80), message("m3", 9)));
    write("projects/app/notes.txt", message("m9", 1));
    const history = createUsageHistory();
    const source = { kind: "claude" as const, home: dir };
    expect(await history.has(source)).toBe(true);
    const records = await history.read([source], now);
    expect(records.map((r) => [r.key, r.output]).sort()).toEqual([
      ["claude:m1:req_m1", 80],
      ["claude:m2:req_m2", 7],
      ["claude:m3:req_m3", 9],
    ]);
  });

  it("says when a home has no history, and reads nothing from it", async () => {
    const { dir } = home();
    const history = createUsageHistory();
    expect(await history.has({ kind: "codex", home: dir })).toBe(false);
    expect(await history.read([{ kind: "codex", home: dir }], now)).toEqual([]);
  });

  it("leaves out what is older than the period, and files not changed within it", async () => {
    const { dir, write } = home();
    const old = now - (HISTORY_DAYS + 3) * DAY;
    write("projects/a/recent.jsonl", lines(message("old", 1, old), message("new", 2)));
    write("projects/a/stale.jsonl", lines(message("lost", 3)), old);
    const records = await createUsageHistory().read([{ kind: "claude", home: dir }], now);
    expect(records.map((r) => r.output)).toEqual([2]);
  });

  it("reads a transcript again only when it changed, and waits for a line to be finished", async () => {
    const { dir, write } = home();
    const file = write("projects/a/live.jsonl", `${lines(message("m1", 5))}${message("m2", 6)}`);
    const history = createUsageHistory();
    const source = { kind: "claude" as const, home: dir };
    expect((await history.read([source], now)).map((r) => r.output)).toEqual([5]);
    // Same size and time: the held figures are used, whatever the bytes say now.
    writeFileSync(file, `${lines(message("m1", 9))}${message("m2", 6)}`);
    utimesSync(file, new Date(now), new Date(now));
    expect((await history.read([source], now)).map((r) => r.output)).toEqual([5]);
    appendFileSync(file, "\n");
    expect((await history.read([source], now)).map((r) => r.output).sort()).toEqual([6, 9]);
  });

  it("reads a Codex rollout in order, across lines longer than one read", async () => {
    const { dir, write } = home();
    const stamp = (second: number) => iso(now - DAY + second * 1000);
    const usage = { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 };
    write(
      "sessions/2026/12/07/rollout-1.jsonl",
      lines(
        JSON.stringify({ type: "session_meta", timestamp: stamp(0), payload: { id: "ses_1" } }),
        JSON.stringify({ type: "response_item", payload: { text: "x".repeat(3 << 20) } }),
        JSON.stringify({ type: "turn_context", timestamp: stamp(1), payload: { model: "gpt-6" } }),
        JSON.stringify({
          type: "token_usage_record",
          timestamp: stamp(2),
          payload: { response_id: "resp_1", usage, note: "y".repeat(2 << 20) },
        }),
      ),
    );
    const records = await createUsageHistory().read([{ kind: "codex", home: dir }], now);
    expect(records).toEqual([
      expect.objectContaining({
        provider: "codex",
        model: "gpt-6",
        session: "ses_1",
        input: 40,
        cacheRead: 60,
        output: 10,
      }),
    ]);
  });
});
