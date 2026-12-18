import type { ThemesConnection } from "@codeforge/contracts";

/** The configuration other MCP clients take, under the server's name (decision 369). */
export function mcpConfig(mcp: ThemesConnection["mcp"]): string {
  const entry = {
    command: mcp.command,
    args: mcp.args,
    ...(Object.keys(mcp.env).length > 0 ? { env: mcp.env } : {}),
  };
  return `${JSON.stringify({ mcpServers: { "codeforge-themes": entry } }, null, 2)}\n`;
}
