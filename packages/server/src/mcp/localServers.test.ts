import { type Logger, noopLogger } from "@codeforge/shared";
import { describe, expect, it, vi } from "vitest";
import { localMcpFiles, readLocalMcp } from "./localServers.ts";

const CODE = "/h/.claude.json";
const DESKTOP = "/h/Library/Application Support/Claude/claude_desktop_config.json";
const files = [
  { source: "claude-code" as const, file: CODE },
  { source: "claude-desktop" as const, file: DESKTOP },
];
const read = (contents: Record<string, unknown>) => (file: string) =>
  file in contents
    ? typeof contents[file] === "string"
      ? (contents[file] as string)
      : JSON.stringify(contents[file])
    : null;

describe("local MCP servers (decision 280)", () => {
  it("finds both files on each platform", () => {
    expect(localMcpFiles("/h", "darwin", undefined)).toEqual(files);
    expect(localMcpFiles("C:\\Users\\a", "win32", "C:\\A")).toEqual([
      { source: "claude-code", file: "C:\\Users\\a\\.claude.json" },
      { source: "claude-desktop", file: "C:\\A\\Claude\\claude_desktop_config.json" },
    ]);
    expect(localMcpFiles("/h", "linux", undefined)).toEqual([
      { source: "claude-code", file: "/h/.claude.json" },
      { source: "claude-desktop", file: "/h/.config/Claude/claude_desktop_config.json" },
    ]);
  });

  it("reads stdio, http and sse servers", () => {
    const entries = readLocalMcp({
      files,
      logger: noopLogger,
      readFile: read({
        [CODE]: {
          mcpServers: {
            godot: { command: "npx", args: ["godot-mcp", 3], env: { A: "1", B: 2 } },
            cal: { type: "http", url: "https://c.test/mcp", headers: { Authorization: "x" } },
            old: { type: "sse", url: "https://o.test/sse" },
          },
        },
      }),
    });
    expect(entries).toEqual([
      {
        name: "cal",
        source: "claude-code",
        transport: "remote",
        config: { type: "http", url: "https://c.test/mcp", headers: { Authorization: "x" } },
      },
      {
        name: "godot",
        source: "claude-code",
        transport: "local",
        config: { type: "stdio", command: "npx", args: ["godot-mcp"], env: { A: "1" } },
      },
      {
        name: "old",
        source: "claude-code",
        transport: "remote",
        config: { type: "sse", url: "https://o.test/sse" },
      },
    ]);
  });

  it("renames the desktop copy of a name Claude Code uses", () => {
    const entries = readLocalMcp({
      files,
      logger: noopLogger,
      readFile: read({
        [CODE]: { mcpServers: { scialign: { type: "http", url: "https://s.test" } } },
        [DESKTOP]: { mcpServers: { scialign: { command: "node", args: ["s.mjs"] } } },
      }),
    });
    expect(entries.map((e) => [e.name, e.source])).toEqual([
      ["scialign", "claude-code"],
      ["scialign_desktop", "claude-desktop"],
    ]);
  });

  it("drops what cannot run", () => {
    const many = Object.fromEntries(
      Array.from({ length: 105 }, (_, i) => [`s${String(i).padStart(3, "0")}`, { command: "x" }]),
    );
    const entries = readLocalMcp({
      files,
      logger: noopLogger,
      readFile: read({
        [CODE]: {
          mcpServers: {
            empty: {},
            numeric: { command: 7 },
            codeforge: { command: "x" },
            [`n${"x".repeat(200)}`]: { command: "x" },
            badType: { type: "ws", url: "wss://w.test" },
            listed: "not an object",
          },
        },
        [DESKTOP]: { mcpServers: many },
      }),
    });
    expect(entries).toHaveLength(100);
    expect(entries.every((e) => e.source === "claude-desktop")).toBe(true);
  });

  it("a missing or broken file gives nothing and one warning naming the file", () => {
    const warn = vi.fn();
    const logger: Logger = { ...noopLogger, warn };
    expect(readLocalMcp({ files, logger, readFile: () => null })).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
    expect(
      readLocalMcp({ files, logger, readFile: read({ [CODE]: "{", [DESKTOP]: "[]" }) }),
    ).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]?.[1]).toEqual({ file: CODE });
  });

  it("lists servers by name", () => {
    const entries = readLocalMcp({
      files,
      logger: noopLogger,
      readFile: read({
        [CODE]: { mcpServers: { zeta: { command: "z" } } },
        [DESKTOP]: { mcpServers: { alpha: { command: "a" } } },
      }),
    });
    expect(entries.map((e) => e.name)).toEqual(["alpha", "zeta"]);
  });
});
