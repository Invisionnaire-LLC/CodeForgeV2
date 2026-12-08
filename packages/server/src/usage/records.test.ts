import { describe, expect, it } from "vitest";
import { codexState, mergeRecord, parseClaudeLine, parseCodexLine } from "./records.ts";

const assistant = (usage: object, patch: object = {}) => ({
  type: "assistant",
  timestamp: "2026-12-08T09:00:00.000Z",
  sessionId: "s1",
  requestId: "req_1",
  message: { id: "msg_1", model: "claude-opus-5-5", usage },
  ...patch,
});

describe("Claude Code transcript lines (decision 230)", () => {
  it("reads an assistant message's tokens, with the hour-long cache writes apart", () => {
    const [record, ...rest] = parseClaudeLine(
      assistant({
        input_tokens: 2,
        cache_read_input_tokens: 40_000,
        cache_creation_input_tokens: 58_000,
        cache_creation: { ephemeral_1h_input_tokens: 50_000, ephemeral_5m_input_tokens: 8000 },
        output_tokens: 539,
        speed: "fast",
      }),
    );
    expect(rest).toEqual([]);
    expect(record).toEqual({
      provider: "claude",
      at: Date.UTC(2026, 11, 8, 9),
      model: "claude-opus-5-5",
      session: "s1",
      input: 2,
      cacheRead: 40_000,
      cacheWrite: 58_000,
      cacheWrite1h: 50_000,
      output: 539,
      speed: "fast",
      reportedCostUsd: null,
      key: "claude:msg_1:req_1",
    });
  });

  it("skips lines that are not a billed assistant message", () => {
    const usage = { input_tokens: 1, output_tokens: 1 };
    expect(parseClaudeLine({ type: "user", message: { usage } })).toEqual([]);
    expect(parseClaudeLine(assistant(usage, { timestamp: "never" }))).toEqual([]);
    expect(
      parseClaudeLine(assistant(usage, { message: { id: "m", model: "<synthetic>", usage } })),
    ).toEqual([]);
    expect(parseClaudeLine(assistant(null as unknown as object))).toEqual([]);
    expect(parseClaudeLine("text")).toEqual([]);
  });

  it("lists an advisor's calls as requests of their own model", () => {
    const records = parseClaudeLine(
      assistant({
        input_tokens: 10,
        output_tokens: 5,
        iterations: [
          { type: "message", input_tokens: 10, output_tokens: 5 },
          {
            type: "advisor_message",
            model: "claude-fable-5-2",
            input_tokens: 300,
            output_tokens: 7,
          },
        ],
      }),
    );
    expect(records.map((r) => [r.model, r.input, r.output, r.key])).toEqual([
      ["claude-opus-5-5", 10, 5, "claude:msg_1:req_1"],
      ["claude-fable-5-2", 300, 7, "claude:msg_1:req_1:advisor:1"],
    ]);
  });

  it("keeps the larger figures of a message seen twice", () => {
    const [first] = parseClaudeLine(assistant({ input_tokens: 10, output_tokens: 1 }));
    const [last] = parseClaudeLine(assistant({ input_tokens: 10, output_tokens: 250 }));
    if (!first || !last) throw new Error("no records");
    expect(mergeRecord(first, last)).toMatchObject({ input: 10, output: 250 });
    expect(mergeRecord(last, first)).toMatchObject({ input: 10, output: 250 });
  });
});

const at = (second: number) => new Date(Date.UTC(2026, 11, 8, 9, 0, second)).toISOString();
const usage = (input: number, cached: number, output: number) => ({
  input_tokens: input,
  cached_input_tokens: cached,
  cache_write_input_tokens: 0,
  output_tokens: output,
  reasoning_output_tokens: 0,
  total_tokens: input + output,
});
const meta = (payload: object = {}) => ({
  type: "session_meta",
  timestamp: at(0),
  payload: { id: "ses_1", ...payload },
});
const turn = (model = "gpt-6") => ({ type: "turn_context", timestamp: at(1), payload: { model } });
const request = (second: number, response: string, used: object) => ({
  type: "token_usage_record",
  timestamp: at(second),
  payload: { response_id: response, model: "gpt-6", usage: used },
});
const snapshot = (second: number, last: object, total?: object) => ({
  type: "event_msg",
  timestamp: at(second),
  payload: { type: "token_count", info: { last_token_usage: last, total_token_usage: total } },
});
const read = (lines: object[]) => {
  const state = codexState();
  return lines.flatMap((line) => parseCodexLine(line, state));
};

describe("Codex rollout lines (decision 230)", () => {
  it("counts each request from its own record, and not again from the running totals", () => {
    const records = read([
      meta(),
      {
        type: "event_msg",
        timestamp: at(1),
        payload: { type: "thread_settings_applied", thread_settings: { service_tier: "priority" } },
      },
      turn(),
      request(2, "resp_1", usage(1000, 800, 50)),
      snapshot(2, usage(1000, 800, 50), usage(1000, 800, 50)),
      request(5, "resp_2", usage(2000, 1500, 70)),
      snapshot(5, usage(2000, 1500, 70), usage(3000, 2300, 120)),
    ]);
    expect(records).toEqual([
      expect.objectContaining({
        provider: "codex",
        model: "gpt-6",
        session: "ses_1",
        // Codex counts cached input inside its input figure.
        input: 200,
        cacheRead: 800,
        output: 50,
        speed: "fast",
        key: "codex:resp_1",
      }),
      expect.objectContaining({ input: 500, cacheRead: 1500, output: 70, key: "codex:resp_2" }),
    ]);
  });

  it("reads an older rollout from the growth of its running totals", () => {
    const records = read([
      meta(),
      turn(),
      snapshot(2, usage(100, 0, 10), usage(100, 0, 10)),
      // The same snapshot written again adds nothing.
      snapshot(3, usage(100, 0, 10), usage(100, 0, 10)),
      // Two requests since the last snapshot: the totals grew by both.
      snapshot(9, usage(300, 200, 5), usage(900, 400, 40)),
    ]);
    expect(records.map((r) => [r.input, r.cacheRead, r.output])).toEqual([
      [100, 0, 10],
      [400, 400, 30],
    ]);
  });

  it("takes a snapshot's own request when the totals started again", () => {
    const records = read([
      meta(),
      turn(),
      snapshot(2, usage(500, 0, 10), usage(5000, 0, 100)),
      snapshot(9, usage(70, 0, 7), usage(70, 0, 7)),
    ]);
    expect(records.map((r) => r.input)).toEqual([500, 70]);
  });

  it("does not count a context-size report or a line it cannot place", () => {
    expect(
      read([
        meta(),
        // No model yet.
        snapshot(1, usage(10, 0, 1), usage(10, 0, 1)),
        turn(),
        snapshot(2, usage(0, 0, 0), usage(0, 0, 0)),
        request(3, "", usage(10, 0, 1)),
        {
          type: "token_usage_record",
          timestamp: at(3),
          payload: { response_id: "r", usage: usage(5, 9, 1) },
        },
      ]),
    ).toEqual([]);
  });

  it("leaves a fork's copied history to its parent, and counts the fork's own requests", () => {
    const copied = (ms: number, response: string) => ({
      ...request(0, response, usage(100, 0, 10)),
      timestamp: new Date(Date.UTC(2026, 11, 8, 9, 0, 0, ms)).toISOString(),
    });
    const records = read([
      meta({ forked_from_id: "ses_0" }),
      turn(),
      copied(20, "resp_a"),
      copied(40, "resp_b"),
      request(8, "resp_c", usage(300, 0, 30)),
    ]);
    expect(records.map((r) => r.key)).toEqual(["codex:resp_c"]);
  });
});
