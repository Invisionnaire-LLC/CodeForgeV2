import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bundledCatalog } from "./catalog.ts";
import {
  accountCatalog,
  acpLaunch,
  childEnvironment,
  claudeCatalogChange,
  claudeConversationExists,
  claudeRestoredCost,
  instanceEnvironment,
  locate,
  loginCommand,
  normalizeHome,
  proposeHome,
  threadShellEnvironment,
} from "./providers.ts";

describe("childEnvironment", () => {
  it("drops variables that would make the agent misbehave and keeps the rest", () => {
    const env = childEnvironment({
      PATH: "/usr/bin",
      HOME: "/home/sam",
      ELECTRON_RUN_AS_NODE: "1",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "sdk-ts",
      CLAUDE_CODE_SSE_PORT: "1234",
      CODEFORGE_HOME: "/data",
      // The server's own account settings never leak into an account (05 rule 5).
      CLAUDE_CONFIG_DIR: "/home/sam/.claude-work",
      CODEX_HOME: "/home/sam/.codex-work",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/home/sam" });
  });
});

describe("S40 — accounts never share state", () => {
  it("gives each account only its own home variable", () => {
    const base = { PATH: "/usr/bin", CLAUDE_CONFIG_DIR: "/somewhere/else" };
    const personal = instanceEnvironment("claude", null, base);
    const work = instanceEnvironment("claude", "/home/sam/.claude-work", base);
    const codex = instanceEnvironment("codex", "/home/sam/.codex-work", base);
    expect(personal.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(work.CLAUDE_CONFIG_DIR).toBe("/home/sam/.claude-work");
    expect(work.CODEX_HOME).toBeUndefined();
    expect(codex).toMatchObject({ CODEX_HOME: "/home/sam/.codex-work", PATH: "/usr/bin" });
    expect(codex.CLAUDE_CONFIG_DIR).toBeUndefined();
  });

  it("gives an account the values set on it, over the server's own and past its allowlist (decision 292)", () => {
    const base = { PATH: "/usr/bin", ANTHROPIC_BASE_URL: "https://elsewhere", SECRET: "x" };
    const env = instanceEnvironment("claude", "/home/sam/.claude-gw", base, ["PATH"], {
      ANTHROPIC_BASE_URL: "http://127.0.0.1:4401",
      ANTHROPIC_AUTH_TOKEN: "sk-local",
    });
    expect(env).toEqual({
      PATH: "/usr/bin",
      ANTHROPIC_BASE_URL: "http://127.0.0.1:4401",
      ANTHROPIC_AUTH_TOKEN: "sk-local",
      CLAUDE_CONFIG_DIR: "/home/sam/.claude-gw",
    });
    // Another account of the same provider gets none of them.
    expect(instanceEnvironment("claude", null, base).ANTHROPIC_AUTH_TOKEN).toBeUndefined();
  });
});

describe("an account's own model list (decision 292)", () => {
  it("becomes its catalog: alphabetical, the first id the default, no efforts", () => {
    expect(accountCatalog(["kimi-k3.1", "glm-5.3"], 5)).toEqual({
      models: [
        { id: "glm-5.3", label: "glm-5.3", isDefault: false, efforts: [], defaultEffort: null },
        { id: "kimi-k3.1", label: "kimi-k3.1", isDefault: true, efforts: [], defaultEffort: null },
      ],
      agentModes: [],
      defaultAgentMode: null,
      source: "account",
      updatedAt: 5,
    });
  });

  it("replaces the bundled list while set, goes back to it when cleared, and is written once", () => {
    const bundled = bundledCatalog("claude");
    const own = claudeCatalogChange({ catalog: bundled, customModels: ["kimi-k3.1"] }, 7);
    expect(own).toMatchObject({ source: "account", models: [{ id: "kimi-k3.1" }] });
    // Unchanged: nothing to write.
    expect(claudeCatalogChange({ catalog: own, customModels: ["kimi-k3.1"] }, 8)).toBeNull();
    expect(claudeCatalogChange({ catalog: own, customModels: ["glm-5.3"] }, 8)).toMatchObject({
      models: [{ id: "glm-5.3" }],
    });
    expect(claudeCatalogChange({ catalog: own, customModels: [] }, 9)).toEqual(bundled);
    expect(claudeCatalogChange({ catalog: bundled, customModels: [] }, 9)).toBeNull();
  });

  it("proposes a home named after the CLI's default plus the account name, never reused", () => {
    const none = () => false;
    const first = proposeHome("claude", "Work", [], none);
    expect(first).toBe(path.join(homedir(), ".claude-work"));
    expect(proposeHome("claude", "Work", [first], none)).toBe(`${first}-2`);
    // A folder already on disk (another tool's, or an old account's) is never reused either.
    expect(proposeHome("claude", "Work", [], (p) => p === first)).toBe(`${first}-2`);
    expect(proposeHome("codex", "Side project!", [], none)).toBe(
      path.join(homedir(), ".codex-side-project"),
    );
  });

  it("types each CLI's own login command", () => {
    expect(loginCommand("claude")).toBe("claude auth login");
    expect(loginCommand("codex")).toBe("codex login");
  });
});

describe("claudeConversationExists (05 rule 15)", () => {
  it("finds a stored conversation in any project folder and says so only when certain", async () => {
    const config = await mkdtemp(path.join(tmpdir(), "codeforge-claude-home-"));
    try {
      const id = "0f1e2d3c-aaaa-bbbb-cccc-1234567890ab";
      // No projects folder yet: nothing was ever stored.
      expect(await claudeConversationExists(config, id)).toBe(false);
      await mkdir(path.join(config, "projects", "C--work-app"), { recursive: true });
      expect(await claudeConversationExists(config, id)).toBe(false);
      await writeFile(path.join(config, "projects", "C--work-app", `${id}.jsonl`), "{}\n");
      expect(await claudeConversationExists(config, id)).toBe(true);
      expect(await claudeConversationExists(config, "../escape")).toBe(false);
    } finally {
      await rm(config, { recursive: true, force: true });
    }
  });
});

describe("claudeRestoredCost (decision 242)", () => {
  it("is the last running cost the CLI saved in the conversation, or nothing", async () => {
    const config = await mkdtemp(path.join(tmpdir(), "codeforge-claude-home-"));
    try {
      const id = "0f1e2d3c-aaaa-bbbb-cccc-1234567890ab";
      const file = path.join(config, "projects", "C--work-app", `${id}.jsonl`);
      expect(await claudeRestoredCost(config, id)).toBeNull();
      await mkdir(path.dirname(file), { recursive: true });
      const line = (entry: unknown) => `${JSON.stringify(entry)}\n`;
      // A long line, as an attached image makes, split across the reader's chunks.
      const long = line({ type: "user", message: { content: "x".repeat(3 << 20) } });
      await writeFile(file, line({ type: "user" }) + long);
      expect(await claudeRestoredCost(config, id)).toBeNull();
      await writeFile(
        file,
        line({ type: "cost-state", sessionId: id, totalCostUSD: 34.5 }) +
          long +
          // A message that only mentions the entry is not one.
          line({ type: "user", message: { content: '{"type":"cost-state","totalCostUSD":99}' } }) +
          line({ type: "cost-state", sessionId: id, totalCostUSD: 38.28 }) +
          line({ type: "last-prompt" }) +
          // Still being written: not an entry yet.
          '{"type":"cost-state","totalCostUSD":40',
      );
      expect(await claudeRestoredCost(config, id)).toBe(38.28);
      expect(await claudeRestoredCost(config, "../escape")).toBeNull();
    } finally {
      await rm(config, { recursive: true, force: true });
    }
  });
});

describe("account options (05 rule 5)", () => {
  it("passes only the system's essentials and listed variables under an allowlist", () => {
    const base = {
      PATH: "/usr/bin",
      HOME: "/home/sam",
      LC_ALL: "C",
      HTTPS_PROXY: "http://proxy",
      ANTHROPIC_BASE_URL: "https://gateway",
      ANTHROPIC_MODEL: "x",
      SECRET_TOKEN: "nope",
      CLAUDE_CONFIG_DIR: "/elsewhere",
    };
    expect(
      instanceEnvironment("claude", "/homes/work", base, ["HTTPS_PROXY", "ANTHROPIC_*"]),
    ).toEqual({
      PATH: "/usr/bin",
      HOME: "/home/sam",
      LC_ALL: "C",
      HTTPS_PROXY: "http://proxy",
      ANTHROPIC_BASE_URL: "https://gateway",
      ANTHROPIC_MODEL: "x",
      CLAUDE_CONFIG_DIR: "/homes/work",
    });
    // No list: the server's environment, cleaned, as before.
    expect(instanceEnvironment("claude", null, base)).toMatchObject({ SECRET_TOKEN: "nope" });
  });

  it("signs in through the account's own CLI when it names one", () => {
    expect(loginCommand("claude", "C:ToolsClaude Codeclaude.exe")).toBe(
      '"C:ToolsClaude Codeclaude.exe" auth login',
    );
    expect(loginCommand("codex", "/opt/codex")).toBe("/opt/codex login");
  });
});

describe("ACP agents (M8)", () => {
  it("start with the registry's command unless the account names its own", () => {
    expect(acpLaunch({ kind: "acp:gemini", binaryPath: null, launchArgs: null })).toEqual({
      command: "gemini",
      args: ["--acp"],
    });
    expect(
      acpLaunch({ kind: "acp:gemini", binaryPath: "/opt/gemini", launchArgs: ["--acp", "-y"] }),
    ).toEqual({ command: "/opt/gemini", args: ["--acp", "-y"] });
    expect(acpLaunch({ kind: "acp:custom", binaryPath: "/bin/agent", launchArgs: null })).toEqual({
      command: "/bin/agent",
      args: [],
    });
    expect(acpLaunch({ kind: "acp:custom", binaryPath: null, launchArgs: null })).toBeNull();
    expect(acpLaunch({ kind: "codex", binaryPath: null, launchArgs: null })).toBeNull();
  });

  it("find a command on the PATH, or at the path given", async () => {
    expect(await locate(process.execPath)).toBe(process.execPath);
    expect(await locate(path.join(tmpdir(), "no-such-agent"))).toBeNull();
    expect(await locate("no-such-agent-cf")).toBeNull();
  });
});

describe("normalizeHome (decision 263)", () => {
  const home = path.resolve("/home/sam");
  it("expands ~, makes the folder absolute and drops a trailing separator", () => {
    expect(normalizeHome("claude", "~/.claude-work/", home)).toBe(path.join(home, ".claude-work"));
    expect(normalizeHome("codex", ` ${path.join(home, "x", "..", ".codex-w")} `, home)).toBe(
      path.join(home, ".codex-w"),
    );
  });
  it("stores the CLI's default folder as none, and leaves other kinds alone", () => {
    expect(normalizeHome("claude", "~/.claude", home)).toBe("");
    expect(normalizeHome("codex", path.join(home, ".Codex"), home)).toBe("");
    expect(normalizeHome("claude", "", home)).toBe("");
    expect(normalizeHome("acp:gemini", "~/x", home)).toBe("~/x");
  });
});

describe("threadShellEnvironment (decision 266)", () => {
  const base = { PATH: "/bin", CLAUDE_CONFIG_DIR: "/server/claude", CODEX_HOME: "/server/codex" };
  it("gives the shell the thread's account folder in place of any other", () => {
    expect(threadShellEnvironment(base, { kind: "claude", homeDir: "/h/.claude-work" })).toEqual({
      PATH: "/bin",
      CLAUDE_CONFIG_DIR: "/h/.claude-work",
    });
    expect(threadShellEnvironment(base, { kind: "codex", homeDir: "/h/.codex-w" })).toEqual({
      PATH: "/bin",
      CODEX_HOME: "/h/.codex-w",
    });
  });
  it("leaves the CLI's default folder to an account without one", () => {
    expect(threadShellEnvironment(base, { kind: "claude", homeDir: null })).toEqual({
      PATH: "/bin",
    });
    expect(threadShellEnvironment(base, null)).toEqual({ PATH: "/bin" });
  });
});

describe("local MCP servers in the registry (decision 280)", () => {
  it("lists them for accounts that exist only after startup, at each health refresh", async () => {
    const { createProviderRegistry } = await import("./providers.ts");
    const { createIdGenerator, noopLogger } = await import("@codeforge/shared");
    const instances: { id: string; kind: string; localMcpOn: string[]; customModels: string[] }[] =
      [];
    const submitted: { type: string; payload: { instanceId?: string } }[] = [];
    const registry = createProviderRegistry({
      read: {
        instances: () => instances,
        instance: (id: string) => instances.find((i) => i.id === id) ?? null,
      } as never,
      replay: {} as never,
      clis: { claude: null, codex: null },
      logger: noopLogger,
      env: {},
      processes: {} as never,
      ids: createIdGenerator({ now: () => 0 }),
      appVersion: "0.0.0",
      localMcp: () => [
        {
          name: "unityMCP",
          source: "claude-desktop",
          transport: "local",
          config: { type: "stdio", command: "uvx" },
        },
      ],
    });
    registry.attach({ submit: (_id: unknown, c: never) => submitted.push(c) } as never);
    // Seeded after the registry is attached, as on a first boot or when an account is added.
    instances.push({ id: "ins_new", kind: "claude", localMcpOn: [], customModels: [] });
    registry.refreshHealth();
    expect(submitted.filter((c) => c.type === "instance.localMcp")).toEqual([
      {
        type: "instance.localMcp",
        payload: {
          instanceId: "ins_new",
          servers: [{ name: "unityMCP", source: "claude-desktop", transport: "local" }],
        },
      },
    ]);
  });
});
