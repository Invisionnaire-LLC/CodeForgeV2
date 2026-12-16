import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  carryCodex,
  carryConversation,
  claudeCompanion,
  claudeLocate,
  codexLocate,
} from "./conversations.ts";

const ID = "0b9e4c1a-1111-4222-8333-444455556666";

function folders() {
  const root = mkdtempSync(path.join(tmpdir(), "cf-carry-"));
  return { work: path.join(root, ".claude-work"), personal: path.join(root, ".claude") };
}

function claudeFile(home: string, text: string, at: number) {
  const dir = path.join(home, "projects", "-Users-sam-app");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${ID}.jsonl`);
  writeFileSync(file, text);
  utimesSync(file, at, at);
  return file;
}

const carryClaude = (target: string, homes: string[]) =>
  carryConversation({ target, homes, locate: claudeLocate(ID), companion: claudeCompanion });

describe("carrying a conversation between accounts (decision 263)", () => {
  it("copies a Claude conversation into an account that has none, with its subagents", async () => {
    const { work, personal } = folders();
    const source = claudeFile(personal, "turn 1\n", 1_000);
    mkdirSync(path.join(claudeCompanion(source), "subagents"), { recursive: true });
    writeFileSync(path.join(claudeCompanion(source), "subagents", "a.jsonl"), "sub\n");

    const carried = await carryClaude(work, [work, personal]);

    expect(carried).toBe(path.join(work, "projects", "-Users-sam-app", `${ID}.jsonl`));
    expect(readFileSync(carried as string, "utf8")).toBe("turn 1\n");
    expect(existsSync(path.join(claudeCompanion(carried as string), "subagents", "a.jsonl"))).toBe(
      true,
    );
  });

  it("replaces an older copy when the thread comes back, and keeps a newer one", async () => {
    const { work, personal } = folders();
    claudeFile(personal, "turn 1\n", 1_000);
    claudeFile(work, "turn 1\nturn 2\n", 2_000);

    // Back on the personal account, whose copy stopped at turn 1.
    const back = await carryClaude(personal, [work, personal]);
    expect(readFileSync(back as string, "utf8")).toBe("turn 1\nturn 2\n");

    // The work copy is no newer than the personal one now: nothing is copied over it.
    claudeFile(personal, "turn 1\nturn 2\nturn 3\n", 3_000);
    const work2 = await carryClaude(work, [work, personal]);
    expect(readFileSync(work2 as string, "utf8")).toBe("turn 1\nturn 2\nturn 3\n");
    const again = await carryClaude(personal, [work, personal]);
    expect(readFileSync(again as string, "utf8")).toBe("turn 1\nturn 2\nturn 3\n");
  });

  it("returns null when no folder has the conversation, and skips folders that are missing", async () => {
    const { work, personal } = folders();
    expect(await carryClaude(work, [work, personal, "/nowhere/at/all"])).toBeNull();
  });

  it("finds a Codex rollout by its id and copies it to the same place in the other home", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "cf-carry-"));
    const [a, b] = [path.join(root, ".codex"), path.join(root, ".codex-work")];
    const day = path.join(a, "sessions", "2026", "12", "09");
    mkdirSync(day, { recursive: true });
    writeFileSync(path.join(day, `rollout-2026-12-09T10-00-00-${ID}.jsonl`), "{}\n");

    const carried = await carryConversation({ target: b, homes: [a, b], locate: codexLocate(ID) });

    expect(carried).toBe(
      path.join(b, "sessions", "2026", "12", "09", `rollout-2026-12-09T10-00-00-${ID}.jsonl`),
    );
    expect(await codexLocate("not-there")(b)).toBeNull();
  });

  it("carries a forked Codex rollout with every one it goes on from (decision 355)", async () => {
    const root = mkdtempSync(path.join(tmpdir(), "cf-carry-"));
    const [a, b] = [path.join(root, ".codex"), path.join(root, ".codex-work")];
    const rollout = (home: string, id: string, base?: string, more = "") => {
      const day = path.join(home, "sessions", "2026", "12", "15");
      mkdirSync(day, { recursive: true });
      const history_base = base && { thread_id: base, end_byte_offset: 40 };
      const meta = JSON.stringify({ type: "session_meta", payload: { id, history_base } });
      writeFileSync(path.join(day, `rollout-x-${id}.jsonl`), `${meta}\n${more}`);
    };
    rollout(a, "first", undefined, "turn 1\n");
    rollout(a, "second", "first");
    rollout(a, "third", "second");

    await carryCodex({ target: b, homes: [a, b], id: "third" });
    for (const id of ["first", "second", "third"]) {
      expect(await codexLocate(id)(b)).not.toBeNull();
    }

    // One already there with the part needed stays as it is.
    const kept = (await codexLocate("first")(b)) as string;
    writeFileSync(kept, "x".repeat(50));
    utimesSync(kept, 1, 1);
    await carryCodex({ target: b, homes: [a, b], id: "third" });
    expect(readFileSync(kept, "utf8")).toBe("x".repeat(50));
  });
});
