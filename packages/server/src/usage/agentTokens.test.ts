import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { agentTokens } from "./agentTokens.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "codeforge-agent-tokens-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const line = (id: string, output: number) =>
  JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-15T08:22:05.775Z",
    requestId: `r-${id}`,
    message: {
      id,
      model: "claude-haiku-4-5",
      usage: {
        input_tokens: 2,
        cache_creation_input_tokens: 100,
        cache_read_input_tokens: 1000,
        output_tokens: output,
      },
    },
  });

describe("a Claude subagent's transcript (decision 333)", () => {
  it("counts each request once, at its last figures", async () => {
    const file = path.join(root, "a.jsonl");
    writeFileSync(file, `${line("m1", 3)}\n${line("m1", 215)}\n${line("m2", 48)}\n{"type":"assi`);
    expect(await agentTokens(file)).toEqual({ input: 2204, cached: 2000, output: 263 });
  });

  it("waits for the last request, which is written just after the CLI says it ended", async () => {
    const file = path.join(root, "a.jsonl");
    writeFileSync(file, `${line("m1", 215)}\n`);
    const read = agentTokens(file, 1102 + 48);
    setTimeout(() => appendFileSync(file, `${line("m2", 48)}\n`), 60);
    expect(await read).toEqual({ input: 2204, cached: 2000, output: 263 });
    // One that never comes is not waited for long.
    expect(await agentTokens(file, 9)).toEqual({ input: 2204, cached: 2000, output: 263 });
  });

  it("is null for a file that is missing, empty or not named in full", async () => {
    const empty = path.join(root, "empty.jsonl");
    writeFileSync(empty, "");
    expect(await agentTokens(empty)).toBeNull();
    expect(await agentTokens(path.join(root, "gone.jsonl"), 5)).toBeNull();
    expect(await agentTokens(root)).toBeNull();
    expect(await agentTokens("a.jsonl")).toBeNull();
  });
});
