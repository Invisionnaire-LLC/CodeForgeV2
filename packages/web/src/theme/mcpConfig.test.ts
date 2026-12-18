import { describe, expect, it } from "vitest";
import { mcpConfig } from "./mcpConfig.ts";

describe("the themes MCP server's configuration for other apps (decision 369)", () => {
  it("names the server and carries the environment only when there is one", () => {
    const desktop = JSON.parse(
      mcpConfig({
        command: "/Applications/CodeForge.app/Contents/MacOS/CodeForge",
        args: ["/app/server.js", "mcp", "--data-dir", "/data"],
        env: { ELECTRON_RUN_AS_NODE: "1" },
      }),
    );
    expect(desktop.mcpServers["codeforge-themes"]).toEqual({
      command: "/Applications/CodeForge.app/Contents/MacOS/CodeForge",
      args: ["/app/server.js", "mcp", "--data-dir", "/data"],
      env: { ELECTRON_RUN_AS_NODE: "1" },
    });
    const plain = JSON.parse(mcpConfig({ command: "node", args: ["main.ts", "mcp"], env: {} }));
    expect(plain.mcpServers["codeforge-themes"]).not.toHaveProperty("env");
  });
});
