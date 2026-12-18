import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { THEME_TOKENS } from "@codeforge/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { answerThemeMcp, runThemeMcp } from "./themeMcp.ts";

const dark = Object.fromEntries(THEME_TOKENS.map((token) => [token, "#101010"]));
const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});
const dataDir = async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "cf-theme-mcp-"));
  dirs.push(dir);
  return dir;
};
const call = (dir: string, name: string, args: Record<string, unknown> = {}) =>
  answerThemeMcp(dir, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  }) as Promise<{ result: { content: { text: string }[]; isError?: boolean } }>;

describe("the themes MCP server (decision 369)", () => {
  it("installs a theme by writing it to the themes folder", async () => {
    const dir = await dataDir();
    const done = await call(dir, "install_theme", {
      theme: { name: "Night Neon", dark, style: { radius: 2 } },
    });
    expect(done.result.isError).toBeUndefined();
    const file = JSON.parse(await readFile(path.join(dir, "themes", "night-neon.json"), "utf8"));
    expect(file).toMatchObject({ name: "Night Neon", light: null, style: { radius: 2 } });
    expect((await call(dir, "list_themes")).result.content[0]?.text).toContain("night-neon.json");
  });

  it("explains what is wrong with a theme, and gives the format", async () => {
    const dir = await dataDir();
    const bad = await call(dir, "install_theme", { theme: { name: "Half", dark: {} } });
    expect(bad.result).toMatchObject({ isError: true });
    expect(bad.result.content[0]?.text).toContain("theme_format");
    expect((await call(dir, "theme_format")).result.content[0]?.text).toContain("data-cf=");
  });

  it("speaks MCP over stdin and stdout, one message a line", async () => {
    const dir = await dataDir();
    const input = new PassThrough();
    const output = new PassThrough();
    const lines: string[] = [];
    output.on("data", (chunk: Buffer) => lines.push(...String(chunk).split("\n").filter(Boolean)));
    const running = runThemeMcp(dir, input, output);
    input.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\n`,
    );
    input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
    input.end();
    await running;
    const [init, list] = lines.map((line) => JSON.parse(line));
    expect(init.result).toMatchObject({
      protocolVersion: "2025-06-18",
      serverInfo: { name: "codeforge-themes" },
    });
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      "theme_format",
      "install_theme",
      "list_themes",
    ]);
  });
});
