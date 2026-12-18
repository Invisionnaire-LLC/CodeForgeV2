import { existsSync } from "node:fs";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ThemesConnection } from "@codeforge/contracts";
import { THEME_MCP_NAME } from "./themeMcp.ts";

export interface ClaudeDesktopPlace {
  platform: NodeJS.Platform;
  homeDir: string;
  env: Record<string, string | undefined>;
}

/** Claude Desktop's settings folder on this machine. */
export function claudeDesktopDir(place: ClaudeDesktopPlace): string {
  if (place.platform === "darwin") {
    return path.join(place.homeDir, "Library", "Application Support", "Claude");
  }
  if (place.platform === "win32") {
    return path.join(place.env.APPDATA || path.join(place.homeDir, "AppData", "Roaming"), "Claude");
  }
  return path.join(place.env.XDG_CONFIG_HOME || path.join(place.homeDir, ".config"), "Claude");
}

/**
 * The command that starts the themes MCP server (decision 369): this very program with `mcp`.
 * In the desktop app that is Electron's executable run as Node, as the shell runs the server.
 */
export function themeMcpCommand(
  dataDir: string,
  run: { execPath: string; entry: string; electron: boolean },
): ThemesConnection["mcp"] {
  return {
    command: run.execPath,
    args: [run.entry, "mcp", "--data-dir", dataDir],
    env: run.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {},
  };
}

type Config = { mcpServers?: Record<string, unknown> } & Record<string, unknown>;

async function readConfig(file: string): Promise<Config | null> {
  if (!existsSync(file)) return {};
  try {
    const data = JSON.parse(await readFile(file, "utf8")) as unknown;
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Config) : null;
  } catch {
    return null;
  }
}

/** Claude Desktop's themes server setup and CodeForge's own (decision 369). */
export function createClaudeDesktopLink(deps: {
  place: ClaudeDesktopPlace;
  folder: string;
  mcp: ThemesConnection["mcp"];
}) {
  const dir = claudeDesktopDir(deps.place);
  const file = path.join(dir, "claude_desktop_config.json");

  const describe = async (): Promise<ThemesConnection> => {
    let claudeDesktop: ThemesConnection["claudeDesktop"] = "not-installed";
    if (existsSync(dir)) {
      const entry = (await readConfig(file))?.mcpServers?.[THEME_MCP_NAME];
      claudeDesktop = !entry
        ? "not-connected"
        : JSON.stringify(entry) === JSON.stringify(deps.mcp)
          ? "connected"
          : "outdated";
    }
    return { folder: deps.folder, mcp: deps.mcp, claudeDesktop };
  };

  return {
    describe,
    /**
     * Adds (or brings up to date) the themes server in Claude Desktop's settings, keeping every
     * other setting and server. A settings file that is not valid JSON is left alone.
     */
    async connect(): Promise<ThemesConnection> {
      if (!existsSync(dir)) throw new Error("Claude Desktop is not installed on this computer.");
      const config = await readConfig(file);
      if (!config) {
        throw new Error(`Claude Desktop's settings are not valid JSON; fix ${file} first.`);
      }
      const next = { ...config, mcpServers: { ...config.mcpServers, [THEME_MCP_NAME]: deps.mcp } };
      await mkdir(dir, { recursive: true });
      const temp = `${file}.codeforge-${process.pid}.tmp`;
      await writeFile(temp, `${JSON.stringify(next, null, 2)}\n`);
      await rename(temp, file);
      return describe();
    },
  };
}
