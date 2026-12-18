import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { claudeDesktopDir, createClaudeDesktopLink, themeMcpCommand } from "./claudeDesktop.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function setup(installed: boolean, config?: string) {
  const home = await mkdtemp(path.join(tmpdir(), "cf-claude-desktop-"));
  dirs.push(home);
  const place = { platform: "darwin" as const, homeDir: home, env: {} };
  const dir = claudeDesktopDir(place);
  if (installed) await mkdir(dir, { recursive: true });
  if (config !== undefined) await writeFile(path.join(dir, "claude_desktop_config.json"), config);
  const mcp = themeMcpCommand("/data", {
    execPath: "/app/CodeForge",
    entry: "/app/server.js",
    electron: true,
  });
  const link = createClaudeDesktopLink({ place, folder: "/data/themes", mcp });
  return { link, file: path.join(dir, "claude_desktop_config.json"), mcp };
}

describe("connecting Claude Desktop to the themes MCP server (decision 369)", () => {
  it("runs the app's own executable as Node, with the data folder", () => {
    expect(
      themeMcpCommand("/data", {
        execPath: "/app/CodeForge",
        entry: "/app/server.js",
        electron: true,
      }),
    ).toEqual({
      command: "/app/CodeForge",
      args: ["/app/server.js", "mcp", "--data-dir", "/data"],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    });
  });

  it("adds the server and keeps Claude Desktop's other settings and servers", async () => {
    const other = { mcpServers: { files: { command: "files-mcp" } }, theme: "dark" };
    const { link, file, mcp } = await setup(true, JSON.stringify(other));
    expect((await link.describe()).claudeDesktop).toBe("not-connected");
    expect((await link.connect()).claudeDesktop).toBe("connected");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      theme: "dark",
      mcpServers: { files: { command: "files-mcp" }, "codeforge-themes": mcp },
    });
  });

  it("says when it is missing or set up for another copy, and leaves a broken file alone", async () => {
    expect((await (await setup(false)).link.describe()).claudeDesktop).toBe("not-installed");
    const old = { mcpServers: { "codeforge-themes": { command: "/old/CodeForge" } } };
    expect((await (await setup(true, JSON.stringify(old))).link.describe()).claudeDesktop).toBe(
      "outdated",
    );
    const broken = await setup(true, "{ not json");
    await expect(broken.link.connect()).rejects.toThrow(/not valid JSON/);
    expect(await readFile(broken.file, "utf8")).toBe("{ not json");
  });
});
