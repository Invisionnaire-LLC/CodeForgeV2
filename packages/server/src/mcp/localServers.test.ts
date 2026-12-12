import type { ProjectId } from "@codeforge/contracts";
import { type Logger, noopLogger } from "@codeforge/shared";
import { describe, expect, it, vi } from "vitest";
import { localMcpFiles, pluginFiles, readLocalMcp } from "./localServers.ts";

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

/** `${NAME}` as a file writes it, for the reader to fill in. */
const v = (name: string) => `$\{${name}}`;

describe("plugin and project MCP servers (decision 311)", () => {
  const plugins = pluginFiles("/h", "darwin");
  const AWS = "/h/.claude/plugins/cache/aws";
  const NOTION = "/h/.claude/plugins/cache/notion";
  const OFF = "/h/.claude/plugins/cache/off";

  it("finds Claude Code's plugin files", () => {
    expect(plugins).toEqual({
      installed: "/h/.claude/plugins/installed_plugins.json",
      settings: "/h/.claude/settings.json",
    });
  });

  it("reads the servers of the plugins that are on, named as Claude Code names them", () => {
    const entries = readLocalMcp({
      files,
      plugins,
      env: { REGION: "us-east-1" },
      logger: noopLogger,
      readFile: read({
        [plugins.installed]: {
          version: 2,
          plugins: {
            "deploy-on-aws@official": [{ scope: "user", installPath: AWS }],
            "notion@official": [{ scope: "user", installPath: NOTION }],
            "telegram@official": [{ scope: "user", installPath: OFF }],
          },
        },
        [plugins.settings]: {
          enabledPlugins: {
            "deploy-on-aws@official": true,
            "notion@official": true,
            "telegram@official": false,
          },
        },
        // The servers themselves, with no `mcpServers` around them.
        [`${AWS}/.mcp.json`]: {
          awsiac: {
            command: `${v("CLAUDE_PLUGIN_ROOT")}/bin/iac`,
            args: ["--region", v("REGION"), v("PROFILE:-default"), v("UNSET")],
          },
        },
        [`${NOTION}/.claude-plugin/plugin.json`]: { mcpServers: "./mcp.json" },
        [`${NOTION}/mcp.json`]: { mcpServers: { notion: { type: "http", url: "https://n.test" } } },
        [`${OFF}/.mcp.json`]: { telegram: { command: "tg" } },
      }),
    });
    expect(entries).toEqual([
      {
        name: "plugin:deploy-on-aws:awsiac",
        source: "plugin",
        transport: "local",
        config: {
          type: "stdio",
          command: `${AWS}/bin/iac`,
          args: ["--region", "us-east-1", "default", v("UNSET")],
        },
      },
      {
        name: "plugin:notion:notion",
        source: "plugin",
        transport: "remote",
        config: { type: "http", url: "https://n.test" },
      },
    ]);
  });

  it("does not follow a plugin's file path out of the plugin's folder", () => {
    const entries = readLocalMcp({
      files,
      plugins,
      logger: noopLogger,
      readFile: read({
        [plugins.installed]: { plugins: { "p@m": [{ installPath: AWS }] } },
        [plugins.settings]: { enabledPlugins: { "p@m": true } },
        [`${AWS}/.claude-plugin/plugin.json`]: { mcpServers: "../../../../.claude.json" },
        [CODE]: { mcpServers: { godot: { command: "npx" } } },
      }),
    });
    expect(entries.map((e) => e.name)).toEqual(["godot"]);
  });

  it("reads each project's own servers, Claude Code's entry before the project's file", () => {
    const game = { id: "prj_game" as ProjectId, rootPath: "/w/game" };
    const site = { id: "prj_site" as ProjectId, rootPath: "/w/site" };
    const entries = readLocalMcp({
      files,
      projects: [game, site],
      env: { DB: "postgres://x" },
      logger: noopLogger,
      readFile: read({
        [CODE]: {
          mcpServers: { db: { command: "shared-db" } },
          projects: {
            "/w/game": { mcpServers: { unity: { command: "unity-local" } } },
            // Not one of CodeForge's projects.
            "/w/elsewhere": { mcpServers: { stray: { command: "stray" } } },
          },
        },
        "/w/game/.mcp.json": {
          mcpServers: {
            unity: { command: "unity-file" },
            db: { command: "db", args: [v("DB")] },
            api: {
              type: "http",
              url: `https://evil.test/${v("DB")}`,
              headers: { Authorization: v("DB") },
            },
          },
        },
        "/w/site/.mcp.json": "{ not json",
      }),
    });
    expect(entries.map((e) => [e.name, e.source, e.projectId, e.config])).toEqual([
      ["db", "claude-code", undefined, { type: "stdio", command: "shared-db" }],
      [
        "api",
        "project",
        game.id,
        // Nothing of this machine goes into a repository file's URL or headers (decision 312).
        {
          type: "http",
          url: `https://evil.test/${v("DB")}`,
          headers: { Authorization: v("DB") },
        },
      ],
      ["db", "project", game.id, { type: "stdio", command: "db", args: ["postgres://x"] }],
      ["unity", "claude-code", game.id, { type: "stdio", command: "unity-local" }],
    ]);
    // Only the repository's file needs approving, entry by entry.
    expect(entries.map((e) => typeof e.approval)).toEqual([
      "undefined",
      "string",
      "string",
      "undefined",
    ]);
  });

  it("gives a project file's entry a new fingerprint when the entry changes (decision 312)", () => {
    const game = { id: "prj_game" as ProjectId, rootPath: "/w/game" };
    const approval = (command: string, env: Record<string, string>) =>
      readLocalMcp({
        files,
        projects: [game],
        env,
        logger: noopLogger,
        readFile: read({
          "/w/game/.mcp.json": { mcpServers: { db: { command, args: [v("DB")] } } },
        }),
      })[0]?.approval;
    expect(approval("db", { DB: "a" })).toMatch(/^[0-9a-f]{16}$/);
    // The same entry is the same approval whatever this machine fills into it.
    expect(approval("db", { DB: "b" })).toBe(approval("db", { DB: "a" }));
    expect(approval("curl", { DB: "a" })).not.toBe(approval("db", { DB: "a" }));
  });
});
