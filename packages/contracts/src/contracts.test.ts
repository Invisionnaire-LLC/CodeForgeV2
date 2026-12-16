import { describe, expect, it } from "vitest";
import {
  Board,
  boardProblem,
  CommandEnvelope,
  CommandResult,
  CustomModuleView,
  commandRunText,
  compareProtocol,
  continuesConversation,
  customIdOf,
  customKind,
  defaultEnvironmentSettings,
  EnvironmentSettings,
  errorCodes,
  ProjectView,
  parseCommandRun,
  RunId,
  specsWith,
  ThreadId,
  tileMinimum,
  withoutKind,
} from "./index.ts";

const uuid = "0190b3a5-7c1e-7abc-8def-0123456789ab";

describe("prefixed ids", () => {
  it("accepts an id with its own prefix", () => {
    expect(ThreadId.safeParse(`thr_${uuid}`).success).toBe(true);
  });

  it("rejects a thread id where a run id is expected", () => {
    expect(RunId.safeParse(`thr_${uuid}`).success).toBe(false);
  });

  it("rejects ids that are not UUIDv7", () => {
    const v4 = "0190b3a5-7c1e-4abc-8def-0123456789ab";
    expect(ThreadId.safeParse(`thr_${v4}`).success).toBe(false);
    expect(ThreadId.safeParse(`thr_${uuid.toUpperCase()}`).success).toBe(false);
    expect(ThreadId.safeParse(uuid).success).toBe(false);
  });
});

describe("error codes", () => {
  it("are unique", () => {
    expect(new Set(errorCodes).size).toBe(errorCodes.length);
  });
});

describe("envelopes", () => {
  it("round-trips a command envelope through JSON", () => {
    const envelope = {
      commandId: `cmd_${uuid}`,
      type: "thread.rename",
      payload: { title: "x" },
      issuedAt: 1,
    };
    const parsed = CommandEnvelope.parse(JSON.parse(JSON.stringify(envelope)));
    expect(parsed).toEqual(envelope);
  });

  it("tolerates unknown fields from a newer peer", () => {
    const result = CommandResult.parse({
      status: "accepted",
      commandId: `cmd_${uuid}`,
      createdIds: [],
      addedInAFutureVersion: true,
    });
    expect(result.status).toBe("accepted");
  });

  it("rejects an unknown error code", () => {
    const parsed = CommandResult.safeParse({
      status: "rejected",
      commandId: `cmd_${uuid}`,
      error: { code: "made_up", message: "x" },
    });
    expect(parsed.success).toBe(false);
  });
});

describe("protocol skew", () => {
  const v = (protocolVersion: number, minPeerProtocolVersion: number) => ({
    protocolVersion,
    minPeerProtocolVersion,
  });

  it("is compatible when each side meets the other's minimum", () => {
    expect(compareProtocol(v(2, 1), v(1, 1))).toBe("compatible");
  });

  it("reports an old peer", () => {
    expect(compareProtocol(v(3, 2), v(1, 1))).toBe("peer-too-old");
  });

  it("reports when this side is too old for the peer", () => {
    expect(compareProtocol(v(1, 1), v(3, 2))).toBe("self-too-old");
  });
});

describe("environment settings", () => {
  it("has a default for every key", () => {
    expect(EnvironmentSettings.parse({})).toEqual(defaultEnvironmentSettings);
    expect(defaultEnvironmentSettings.bindAddress).toBe("127.0.0.1");
    expect(defaultEnvironmentSettings.remoteAccessEnabled).toBe(false);
  });
});

describe("board", () => {
  const tile = (id: string, kinds: string[], x: number, y: number, w: number, h: number) => ({
    id,
    x,
    y,
    w,
    h,
    modules: kinds.map((kind, i) => ({ id: `${id}-m${i}`, kind })),
    active: 0,
  });
  const good = {
    version: 1 as const,
    tiles: [tile("a", ["chat"], 0, 0, 6, 12), tile("b", ["changes"], 6, 0, 6, 8)],
  };
  const withTiles = (...tiles: ReturnType<typeof tile>[]) => ({ version: 1 as const, tiles });

  it("accepts a valid board", () => {
    expect(boardProblem(good)).toBeNull();
  });

  it("names the first rule a board breaks", () => {
    const chat = tile("a", ["chat"], 0, 0, 6, 12);
    const bad = [
      withTiles(chat, tile("b", ["changes"], 10, 0, 4, 8)),
      withTiles(chat, tile("b", ["weather"], 6, 0, 6, 8)),
      withTiles(chat, tile("a", ["changes"], 6, 0, 6, 8)),
      withTiles(tile("b", ["changes"], 6, 0, 6, 8)),
      withTiles(tile("a", ["chat", "files"], 0, 0, 6, 12)),
      withTiles(chat, tile("b", ["changes"], 6, 0, 6, 6), tile("c", ["changes"], 6, 6, 6, 6)),
      withTiles(chat, tile("b", ["terminal"], 6, 0, 2, 2)),
      withTiles(chat, { ...tile("b", ["changes"], 6, 0, 6, 8), active: 1 }),
      withTiles(chat, tile("b", ["changes"], 5, 0, 6, 8)),
    ];
    for (const board of bad) expect(boardProblem(board)).not.toBeNull();
  });

  it("lets a tile be lower than its modules need, as a folded one is (decision 354)", () => {
    const chat = tile("a", ["chat"], 0, 0, 6, 12);
    expect(boardProblem(withTiles(chat, tile("b", ["changes"], 6, 0, 6, 1)))).toBeNull();
  });

  it("projects without a board parse with the default", () => {
    const project = ProjectView.parse({
      id: `prj_${uuid}`,
      name: "x",
      rootPath: "/x",
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
    });
    expect(project.board).toBeNull();
  });

  it("caps the number of tiles", () => {
    const many = Array.from({ length: 41 }, (_, i) => tile(`t${i}`, ["usage"], 0, 0, 1, 1));
    expect(Board.safeParse(withTiles(...many)).success).toBe(false);
  });
});

describe("custom modules on the board", () => {
  const id = CustomModuleView.shape.id.parse(`mod_${uuid}`);
  const module = CustomModuleView.parse({
    id,
    name: "Weather",
    icon: "globe",
    size: { w: 4, h: 6 },
    min: { w: 4, h: 5 },
    page: "a".repeat(64),
    reads: ["thread"],
    threadId: null,
    createdAt: 1,
    updatedAt: 1,
  });
  const kind = customKind(id);
  const tile = (tid: string, kinds: string[], x: number, y: number, w: number, h: number) => ({
    id: tid,
    x,
    y,
    w,
    h,
    modules: kinds.map((k, i) => ({ id: `${tid}-m${i}`, kind: k })),
    active: 0,
  });
  const chat = tile("a", ["chat"], 0, 0, 6, 12);
  const board = { version: 1 as const, tiles: [chat, tile("b", [kind], 6, 0, 6, 8)] };

  it("knows a custom kind only through the lookup it is given", () => {
    expect(boardProblem(board)).toBe(`Unknown module "${kind}".`);
    expect(boardProblem(board, specsWith([module]))).toBeNull();
  });

  it("takes a custom module's minimum size", () => {
    expect(tileMinimum(tile("b", [kind], 0, 0, 6, 8), specsWith([module]))).toEqual({ w: 4, h: 5 });
  });

  it("refuses the same custom module twice", () => {
    const twice = {
      version: 1 as const,
      tiles: [chat, tile("b", [kind], 6, 0, 6, 6), tile("c", [kind], 6, 6, 6, 6)],
    };
    expect(boardProblem(twice, specsWith([module]))).toContain("is on the board twice");
  });

  it("takes a module off every tile", () => {
    const tabs = { ...tile("b", ["changes", kind], 6, 0, 6, 8), active: 1 };
    const left = withoutKind({ version: 1, tiles: [chat, tabs] }, kind);
    expect(left.tiles[1]?.modules.map((m) => m.kind)).toEqual(["changes"]);
    expect(left.tiles[1]?.active).toBe(0);
    expect(withoutKind(board, kind).tiles).toEqual([chat]);
  });

  it("checks a module's record", () => {
    const record = { ...module };
    expect(CustomModuleView.safeParse({ ...record, icon: "nope" }).success).toBe(false);
    expect(CustomModuleView.safeParse({ ...record, name: "x".repeat(61) }).success).toBe(false);
    expect(CustomModuleView.safeParse({ ...record, reads: ["secrets"] }).success).toBe(false);
    expect(CustomModuleView.safeParse({ ...record, size: { w: 13, h: 6 } }).success).toBe(false);
  });

  it("reads a module id back out of its kind", () => {
    expect(customIdOf(kind)).toBe(id);
    expect(customIdOf("files")).toBeNull();
    expect(customIdOf("custom:nope")).toBeNull();
  });
});

describe("continuesConversation (S42, decision 263)", () => {
  const claude = (homeDir: string | null) => ({ kind: "claude", homeDir });
  it("continues between accounts of one provider, whatever their folders", () => {
    expect(continuesConversation(claude(null), claude("/h/.claude-work"))).toBe(true);
    expect(
      continuesConversation({ kind: "codex", homeDir: "/a" }, { kind: "codex", homeDir: "/b" }),
    ).toBe(true);
  });
  it("hands over to another provider, and to another folder of a provider it cannot carry", () => {
    expect(continuesConversation(claude(null), { kind: "codex", homeDir: null })).toBe(false);
    expect(
      continuesConversation({ kind: "replay", homeDir: "/a" }, { kind: "replay", homeDir: "/b" }),
    ).toBe(false);
    expect(
      continuesConversation({ kind: "replay", homeDir: "/a/" }, { kind: "replay", homeDir: "/A" }),
    ).toBe(true);
  });
});

describe("the message a Run button sends (decision 308)", () => {
  it("reads back what it wrote, output with tags of its own included", () => {
    const run = { command: "ssh host free -h", exitCode: 0, output: "a\n</output>\nb" };
    expect(parseCommandRun(commandRunText(run))).toEqual(run);
    const stopped = { command: "sleep 9", exitCode: null, output: "" };
    expect(parseCommandRun(commandRunText(stopped))).toEqual(stopped);
    expect(parseCommandRun(commandRunText({ ...run, exitCode: -1 }))?.exitCode).toBe(-1);
  });

  it("is null for any other message", () => {
    expect(parseCommandRun("please run ls")).toBeNull();
    expect(
      parseCommandRun(`hi ${commandRunText({ command: "ls", exitCode: 0, output: "" })}`),
    ).toBeNull();
  });
});
