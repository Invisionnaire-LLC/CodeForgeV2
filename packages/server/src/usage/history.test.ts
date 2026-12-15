import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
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

describe("reading the CLIs' session histories (decision 229)", () => {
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

  it("reuses unchanged figures after restart and midnight, with the current cutoff and owner", async () => {
    const { dir, write } = home();
    const source = { kind: "claude" as const, home: dir, account: "first" };
    const cache = path.join(dir, "cache");
    const oldest = Math.floor(now / DAY) * DAY - HISTORY_DAYS * DAY;
    const contents = (output: number) =>
      lines(
        message("old", 1, oldest),
        message("new", output),
        '{"type":"user","text":"private prompt"}',
      );
    const file = write("projects/app/live.jsonl", contents(5));
    expect(await createUsageHistory(cache).read([source], now)).toHaveLength(2);
    const name = readdirSync(cache)[0] ?? "";
    expect(readFileSync(path.join(cache, name), "utf8")).not.toContain("private prompt");

    // Same metadata but different bytes prove the next process used the saved figures.
    write("projects/app/live.jsonl", contents(9));
    const restarted = createUsageHistory(cache);
    expect(await restarted.read([{ ...source, account: "second" }], now + DAY)).toEqual([
      expect.objectContaining({ account: "second", output: 5 }),
    ]);
    appendFileSync(file, lines(message("another", 7)));
    expect((await restarted.read([source], now + DAY)).map((r) => r.output)).toEqual([9, 7]);
    expect(readdirSync(cache)).toHaveLength(1);
    expect(readdirSync(cache)).not.toContain(name);
    unlinkSync(file);
    expect(await restarted.read([source], now + DAY)).toEqual([]);
    expect(readdirSync(cache)).toEqual([]);
  });

  it("recovers from invalid cache entries and an unavailable cache directory", async () => {
    const { dir, write } = home();
    const source = { kind: "claude" as const, home: dir };
    const cache = path.join(dir, "cache");
    const file = write("projects/a.jsonl", lines(message("m", 3)));
    const expected = await createUsageHistory(cache).read([source], now);
    writeFileSync(path.join(cache, readdirSync(cache)[0] ?? ""), '{"since":0,"records":[{}]}');
    expect(await createUsageHistory(cache).read([source], now)).toEqual(expected);
    expect(await createUsageHistory(file).read([source], now)).toEqual(expected);
  });

  it("keeps Codex context and usage around large compactions and tool results", async () => {
    const { dir, write } = home();
    const line = (type: string, payload: unknown) =>
      JSON.stringify({ timestamp: iso(now), ordinal: 1, type, payload });
    const big = "x".repeat(2 << 20);
    const used = { input_tokens: 12, output_tokens: 8 };
    write(
      "sessions/a.jsonl",
      lines(
        line("session_meta", { id: "s" }),
        line("turn_context", { model: "m" }),
        line("compacted", { replacement_history: [{ type: "turn_context", content: big }] }),
        line("event_msg", {
          type: "thread_settings_applied",
          thread_settings: { service_tier: "fast" },
        }),
        line("event_msg", { type: "item_completed", item: { type: "token_count", text: big } }),
        line("event_msg", { type: "token_count", info: { last_token_usage: used } }),
        line("response_item", { type: "custom_tool_call_output", output: big }),
        line("token_usage_record", { response_id: "r", usage: used }),
      ),
    );
    const records = await createUsageHistory().read([{ kind: "codex", home: dir }], now);
    expect(records.map((r) => [r.key, r.model, r.speed, r.input])).toEqual([
      [null, "m", "fast", 12],
      ["codex:r", "m", "fast", 12],
    ]);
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
