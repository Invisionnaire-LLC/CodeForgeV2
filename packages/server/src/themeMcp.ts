import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import type { Readable, Writable } from "node:stream";
import { BUILTIN_THEME_IDS } from "@codeforge/contracts";
import pkg from "../package.json" with { type: "json" };
import { parseThemeFile } from "./themeFile.ts";
import { THEME_FORMAT } from "./themeGuide.ts";

/** The name other apps list this server under (decision 369). */
export const THEME_MCP_NAME = "codeforge-themes";

const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const INSTRUCTIONS =
  "Makes and installs CodeForge app themes. Call theme_format before writing one, then install_theme. The user picks an installed theme in CodeForge's Settings > Appearance.";

const object = (properties: Record<string, unknown>, required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const THEME_MCP_TOOLS = [
  {
    name: "theme_format",
    description: "How a CodeForge theme is written: its colors, style and CSS hooks.",
    inputSchema: object({}, []),
  },
  {
    name: "install_theme",
    description:
      "Install a CodeForge theme, written as theme_format says. The same name replaces the theme installed before.",
    inputSchema: object({ theme: { type: "object" } }, ["theme"]),
  },
  {
    name: "list_themes",
    description: "The themes CodeForge has: built in and installed, with their ids.",
    inputSchema: object({}, []),
  },
] as const;

/** The installed themes' ids and names, read from the database without writing to it. */
function installedThemes(dataDir: string): { id: string; name: string }[] {
  const file = path.join(dataDir, "codeforge.db");
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return db
      .prepare("SELECT data FROM themes ORDER BY name")
      .all()
      .map((row) => JSON.parse(String(row.data)) as { id: string; name: string })
      .map(({ id, name }) => ({ id, name }));
  } catch {
    return [];
  } finally {
    db.close();
  }
}

type Outcome = { text: string; error?: boolean };

/**
 * What the themes MCP server does for one tool call (decision 369). Installing writes the theme
 * into the themes folder, which the running server reads within a second, or at its next start.
 */
async function callThemeTool(
  dataDir: string,
  name: string,
  args: Record<string, unknown>,
): Promise<Outcome> {
  const dir = path.join(dataDir, "themes");
  switch (name) {
    case "theme_format":
      return { text: THEME_FORMAT };
    case "install_theme": {
      const theme = args.theme;
      const parsed =
        typeof theme === "string"
          ? parseThemeFile(theme)
          : parseThemeFile((theme ?? {}) as Record<string, unknown>);
      if (!parsed.ok) {
        return {
          text: `${parsed.problem.replace(/\.$/, "")}. Call theme_format for the format.`,
          error: true,
        };
      }
      const {
        name: themeName,
        light,
        dark,
        style,
        shader,
        particles,
        preview,
        customCss,
      } = parsed.theme;
      // Fonts go as given (data, an absolute path, or a file already beside it): the server
      // keeps them when it reads the file (decision 371).
      const fonts = parsed.fonts.length > 0 ? { fonts: parsed.fonts } : {};
      // Images the same way (decision 375).
      const images = parsed.images.length > 0 ? { images: parsed.images } : {};
      await mkdir(dir, { recursive: true });
      await writeFile(
        path.join(dir, `${parsed.theme.id}.json`),
        `${JSON.stringify({ name: themeName, light, dark, ...(style ? { style } : {}), ...(shader ? { shader } : {}), ...(particles ? { particles } : {}), ...(preview ? { preview } : {}), ...fonts, ...images, customCss }, null, 2)}\n`,
      );
      return {
        text: `Installed "${themeName}" (id ${parsed.theme.id}). CodeForge picks it up within a second while it runs, or when it next starts; tell the user to choose it in Settings > Appearance.`,
      };
    }
    case "list_themes": {
      const installed = installedThemes(dataDir);
      const files = (await readdir(dir).catch(() => [] as string[])).filter((f) =>
        f.endsWith(".json"),
      );
      return {
        text: [
          `Built in: ${BUILTIN_THEME_IDS.join(", ")}`,
          `Installed: ${installed.map((t) => `${t.id} (${t.name})`).join(", ") || "none"}`,
          `Files in ${dir}: ${files.join(", ") || "none"}`,
        ].join("\n"),
      };
    }
    default:
      return { text: `No tool ${name}.`, error: true };
  }
}

/** One JSON-RPC message in, its answer out (null for a notification). */
export async function answerThemeMcp(
  dataDir: string,
  message: Record<string, unknown>,
): Promise<unknown> {
  const id = message.id;
  if (id === undefined || id === null) return null;
  const params = (
    typeof message.params === "object" && message.params ? message.params : {}
  ) as Record<string, unknown>;
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id, result });
  switch (message.method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return reply({
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: THEME_MCP_NAME, version: pkg.version },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return reply({});
    case "tools/list":
      return reply({ tools: THEME_MCP_TOOLS });
    case "tools/call": {
      const args = (
        typeof params.arguments === "object" && params.arguments ? params.arguments : {}
      ) as Record<string, unknown>;
      const outcome = await callThemeTool(dataDir, String(params.name), args).catch(
        (error: unknown) => ({
          text: error instanceof Error ? error.message : String(error),
          error: true,
        }),
      );
      return reply({
        content: [{ type: "text", text: outcome.text }],
        ...(outcome.error ? { isError: true } : {}),
      });
    }
    default:
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${String(message.method)}` },
      };
  }
}

/**
 * `codeforge-server mcp`: the themes MCP server on stdin and stdout, for Claude Desktop and
 * other apps (decision 369). It needs no running server and no sign-in: it only writes files to
 * the themes folder of this user's data folder.
 */
export async function runThemeMcp(
  dataDir: string,
  input: Readable = process.stdin,
  output: Writable = process.stdout,
): Promise<number> {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      continue;
    }
    const answer = await answerThemeMcp(dataDir, message);
    if (answer) output.write(`${JSON.stringify(answer)}\n`);
  }
  return 0;
}
