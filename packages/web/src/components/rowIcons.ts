/**
 * The kinds of row in the timeline that wear an icon (decision 257), so a command, a group of
 * them, the agent's reasoning, a subagent and each sort of tool tell apart at a glance.
 */
export const ROW_ICON_SLOTS = [
  "command",
  "commands",
  "reasoning",
  "subagent",
  "file",
  "read",
  "search",
  "find",
  "webSearch",
  "webFetch",
  "todo",
  "plan",
  "question",
  "skill",
  "mcp",
  "image",
  "tool",
] as const;
export type RowIconSlot = (typeof ROW_ICON_SLOTS)[number];

/** The icons a row can wear; Settings offers these. Drawn by `RowGlyph`, loaded apart. */
export const ROW_ICON_NAMES = [
  "terminal",
  "squareTerminal",
  "lightbulb",
  "brain",
  "bot",
  "filePen",
  "fileText",
  "eye",
  "textSearch",
  "folderSearch",
  "search",
  "globe",
  "listTodo",
  "clipboardList",
  "question",
  "sparkles",
  "plug",
  "image",
  "wrench",
  "hammer",
  "zap",
  "code",
  "cpu",
  "layers",
] as const;
export type RowIconName = (typeof ROW_ICON_NAMES)[number];
/** A slot's choice: an icon, or none at all. */
export type RowIconChoice = RowIconName | "none";

export const DEFAULT_ROW_ICONS: Readonly<Record<RowIconSlot, RowIconName>> = {
  command: "terminal",
  commands: "squareTerminal",
  reasoning: "lightbulb",
  subagent: "bot",
  file: "filePen",
  read: "fileText",
  search: "textSearch",
  find: "folderSearch",
  webSearch: "search",
  webFetch: "globe",
  todo: "listTodo",
  plan: "clipboardList",
  question: "question",
  skill: "sparkles",
  mcp: "plug",
  image: "image",
  tool: "wrench",
};

const TOOL_SLOTS: Readonly<Record<string, RowIconSlot>> = {
  read: "read",
  notebookread: "read",
  edit: "file",
  multiedit: "file",
  write: "file",
  notebookedit: "file",
  grep: "search",
  toolsearch: "search",
  glob: "find",
  ls: "find",
  websearch: "webSearch",
  webfetch: "webFetch",
  todowrite: "todo",
  enterplanmode: "plan",
  exitplanmode: "plan",
  askuserquestion: "question",
  skill: "skill",
  bash: "command",
  bashoutput: "command",
  killshell: "command",
  "view image": "image",
  "generate image": "image",
};

/**
 * Which slot a tool call's icon comes from, by the tool's name as the provider gives it: Claude's
 * own tools by name, an MCP server's tool (`mcp__server__tool`, Codex's `server: tool`) as MCP,
 * anything else as a plain tool.
 */
export function toolSlot(name: string): RowIconSlot {
  const known = TOOL_SLOTS[name.trim().toLowerCase()];
  if (known) return known;
  if (/^mcp__/.test(name) || /^[\w.-]+: \S/.test(name)) return "mcp";
  return "tool";
}

/** This device's choices, as kept in the browser; anything unknown is dropped. */
export function parseRowIcons(text: string | null): Partial<Record<RowIconSlot, RowIconChoice>> {
  if (!text) return {};
  try {
    const saved = JSON.parse(text) as unknown;
    if (!saved || typeof saved !== "object") return {};
    const choices: Partial<Record<RowIconSlot, RowIconChoice>> = {};
    for (const [slot, choice] of Object.entries(saved)) {
      if (!(ROW_ICON_SLOTS as readonly string[]).includes(slot)) continue;
      if (choice === "none" || (ROW_ICON_NAMES as readonly unknown[]).includes(choice)) {
        choices[slot as RowIconSlot] = choice as RowIconChoice;
      }
    }
    return choices;
  } catch {
    return {};
  }
}

/** The icon a slot shows with these choices: the chosen one, the default, or null for none. */
export function rowIcon(
  slot: RowIconSlot,
  choices: Partial<Record<RowIconSlot, RowIconChoice>>,
): RowIconName | null {
  const choice = choices[slot] ?? DEFAULT_ROW_ICONS[slot];
  return choice === "none" ? null : choice;
}
