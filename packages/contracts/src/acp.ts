/**
 * Known Agent Client Protocol agents (05, generic ACP adapter, M8): data, not code. Each entry is
 * how the agent starts in ACP mode once installed and on the PATH, and how to install it. Commands
 * come from the official ACP registry (cdn.agentclientprotocol.com/registry). An account of kind
 * `acp:custom` names its own command and arguments.
 */
export interface AcpAgent {
  id: string;
  label: string;
  /** The executable looked up on the PATH; an account may name another file instead. */
  command: string;
  args: readonly string[];
  /** A shell command that installs it, when one package manager owns it. */
  install: string | null;
  /** Where its own setup instructions are. */
  url: string;
}

export const ACP_AGENTS: readonly AcpAgent[] = [
  {
    id: "gemini",
    label: "Gemini CLI",
    command: "gemini",
    args: ["--acp"],
    install: "npm install -g @google/gemini-cli",
    url: "https://github.com/google-gemini/gemini-cli",
  },
  {
    id: "claude-acp",
    label: "Claude Agent (ACP)",
    command: "claude-agent-acp",
    args: [],
    install: "npm install -g @agentclientprotocol/claude-agent-acp",
    url: "https://github.com/agentclientprotocol/claude-agent-acp",
  },
  {
    id: "codex-acp",
    label: "Codex (ACP)",
    command: "codex-acp",
    args: [],
    install: "npm install -g @agentclientprotocol/codex-acp",
    url: "https://github.com/agentclientprotocol/codex-acp",
  },
  {
    id: "opencode",
    label: "OpenCode",
    command: "opencode",
    args: ["acp"],
    install: "npm install -g opencode-ai",
    url: "https://opencode.ai",
  },
  {
    id: "goose",
    label: "goose",
    command: "goose",
    args: ["acp"],
    install: null,
    url: "https://block.github.io/goose/",
  },
  {
    id: "github-copilot-cli",
    label: "GitHub Copilot CLI",
    command: "copilot",
    args: ["--acp"],
    install: "npm install -g @github/copilot",
    url: "https://github.com/github/copilot-cli",
  },
  {
    id: "qwen-code",
    label: "Qwen Code",
    command: "qwen",
    args: ["--acp"],
    install: "npm install -g @qwen-code/qwen-code",
    url: "https://github.com/QwenLM/qwen-code",
  },
  {
    id: "cline",
    label: "Cline",
    command: "cline",
    args: ["--acp"],
    install: "npm install -g cline",
    url: "https://cline.bot/cli",
  },
  {
    id: "auggie",
    label: "Auggie CLI",
    command: "auggie",
    args: ["--acp"],
    install: "npm install -g @augmentcode/auggie",
    url: "https://www.augmentcode.com/",
  },
];

/** An agent the registry does not list: the account names the command and its arguments. */
export const ACP_CUSTOM = "custom";

const PREFIX = "acp:";

/** The account kind for an ACP agent. */
export const acpKind = (agentId: string) => `${PREFIX}${agentId}`;

/** The agent id of an ACP account kind, or null for other kinds. */
export function acpAgentId(kind: string): string | null {
  return kind.startsWith(PREFIX) ? kind.slice(PREFIX.length) : null;
}

/** The registry entry for an account kind; null for custom agents and other kinds. */
export function acpAgent(kind: string): AcpAgent | null {
  const id = acpAgentId(kind);
  return ACP_AGENTS.find((a) => a.id === id) ?? null;
}
