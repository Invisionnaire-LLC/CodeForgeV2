import {
  Archive,
  CalendarClock,
  Camera,
  FlaskConical,
  FolderGit2,
  GitBranch,
  GitCompare,
  GitFork,
  Globe,
  HardDrive,
  Info,
  Keyboard,
  KeyRound,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  Mic,
  MonitorSmartphone,
  Palette,
  Server,
  SlidersHorizontal,
  Smartphone,
  Users,
  Wrench,
} from "lucide-react";
import type { MessageKey } from "../../i18n/en.ts";

export type SettingsPath =
  | "/settings/general"
  | "/settings/threads"
  | "/settings/accounts"
  | "/settings/devices"
  | "/settings/appearance"
  | "/settings/keybindings";

export interface SettingsPageEntry {
  to: SettingsPath;
  label: MessageKey;
  icon: LucideIcon;
  /** Only for a device that may change the server (admin). */
  admin: boolean;
}

/** A page planned in TODO.md and not built yet: shown locked, with no link (decision 299). */
interface SettingsSoonEntry {
  label: MessageKey;
  icon: LucideIcon;
}

/**
 * The menu's groups, in order; a group without a name comes first (decision 296). `soon` lists
 * the pages still to come, shown locked after the group's pages (decision 299).
 */
export const SETTINGS_GROUPS: readonly {
  label: MessageKey | null;
  pages: readonly SettingsPageEntry[];
  soon: readonly SettingsSoonEntry[];
}[] = [
  {
    label: null,
    pages: [
      { to: "/settings/general", label: "settings.general", icon: SlidersHorizontal, admin: false },
      { to: "/settings/appearance", label: "theme.title", icon: Palette, admin: false },
      { to: "/settings/keybindings", label: "keybindings.title", icon: Keyboard, admin: false },
    ],
    soon: [
      { label: "settings.page.chat", icon: MessageSquare },
      { label: "settings.page.diffs", icon: GitCompare },
      { label: "settings.page.voice", icon: Mic },
    ],
  },
  {
    label: "settings.group.agents",
    pages: [
      { to: "/settings/accounts", label: "accounts.title", icon: Users, admin: true },
      { to: "/settings/threads", label: "settings.threads", icon: MessagesSquare, admin: false },
    ],
    soon: [
      { label: "settings.page.tools", icon: Wrench },
      { label: "settings.page.scheduled", icon: CalendarClock },
      { label: "settings.page.archive", icon: Archive },
    ],
  },
  {
    label: "settings.group.code",
    pages: [],
    soon: [
      { label: "settings.page.projects", icon: FolderGit2 },
      { label: "settings.page.sourceControl", icon: GitBranch },
      { label: "settings.page.worktrees", icon: GitFork },
    ],
  },
  {
    label: "settings.group.connections",
    pages: [
      { to: "/settings/devices", label: "devices.title", icon: MonitorSmartphone, admin: true },
    ],
    soon: [
      { label: "settings.page.browser", icon: Globe },
      { label: "settings.page.simulators", icon: Smartphone },
      { label: "settings.page.snapshots", icon: Camera },
      { label: "settings.page.environments", icon: Server },
      { label: "settings.page.secrets", icon: KeyRound },
    ],
  },
  {
    label: "settings.group.system",
    pages: [],
    soon: [
      { label: "settings.page.maintenance", icon: HardDrive },
      { label: "settings.page.labs", icon: FlaskConical },
      { label: "settings.page.about", icon: Info },
    ],
  },
];

/**
 * Every setting the search finds: the row's `id` on its page, its name and its short line.
 * A row listed here passes the same `id` to its `SettingRow`.
 */
export const SETTINGS_INDEX: readonly {
  id: string;
  to: SettingsPath;
  label: MessageKey;
  hint: MessageKey;
}[] = [
  {
    id: "title-generation",
    to: "/settings/general",
    label: "settings.titleGeneration",
    hint: "settings.titleGenerationHint",
  },
  {
    id: "commit-messages",
    to: "/settings/general",
    label: "settings.commitMessageGeneration",
    hint: "settings.commitMessageGenerationHint",
  },
  {
    id: "default-model",
    to: "/settings/threads",
    label: "threads.defaultModel",
    hint: "threads.defaultModelHint",
  },
  {
    id: "fallback-model",
    to: "/settings/threads",
    label: "threads.fallbackModel",
    hint: "threads.fallbackModelHint",
  },
  { id: "mode", to: "/settings/threads", label: "threads.mode", hint: "threads.modeHint" },
  {
    id: "start-in",
    to: "/settings/threads",
    label: "threads.startIn",
    hint: "threads.startInHint",
  },
  {
    id: "worktree-dir",
    to: "/settings/threads",
    label: "threads.worktreeDir",
    hint: "threads.worktreeDirHint",
  },
  { id: "theme", to: "/settings/appearance", label: "theme.section", hint: "theme.scope" },
  {
    id: "themes-claude-desktop",
    to: "/settings/appearance",
    label: "themeShare.claudeDesktop",
    hint: "themeShare.claudeDesktopHint",
  },
  {
    id: "theme-effects",
    to: "/settings/appearance",
    label: "themeEffects.label",
    hint: "themeEffects.hint",
  },
  {
    id: "themes-folder",
    to: "/settings/appearance",
    label: "themeShare.folder",
    hint: "themeShare.folderHint",
  },
  {
    id: "tool-calls",
    to: "/settings/appearance",
    label: "display.toolCalls",
    hint: "display.toolCallsLine",
  },
  {
    id: "run-usage",
    to: "/settings/appearance",
    label: "display.runUsage",
    hint: "display.runUsageHint",
  },
  { id: "debug", to: "/settings/appearance", label: "display.debug", hint: "display.debugLine" },
  {
    id: "row-icons",
    to: "/settings/appearance",
    label: "display.rowIcons",
    hint: "display.rowIconsLine",
  },
  { id: "language", to: "/settings/appearance", label: "language.label", hint: "language.hint" },
];

/**
 * What a search finds: pages whose name matches, then settings whose name or line matches, each
 * word of the query somewhere in the text, case ignored. `text` reads a message.
 */
export function searchSettings(
  query: string,
  text: (key: MessageKey) => string,
  admin: boolean,
): { to: SettingsPath; id: string | null; label: string; page: string }[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const pages = SETTINGS_GROUPS.flatMap((g) => g.pages).filter((p) => admin || !p.admin);
  const pageName = (to: SettingsPath) => {
    const page = pages.find((p) => p.to === to);
    return page ? text(page.label) : null;
  };
  const matches = (haystack: string) => words.every((w) => haystack.toLowerCase().includes(w));
  const pageHits = pages
    .filter((p) => matches(text(p.label)))
    .map((p) => ({ to: p.to, id: null, label: text(p.label), page: text(p.label) }));
  const rowHits = SETTINGS_INDEX.flatMap((row) => {
    const page = pageName(row.to);
    if (page === null || !matches(`${text(row.label)} ${text(row.hint)}`)) return [];
    return [{ to: row.to, id: row.id, label: text(row.label), page }];
  });
  return [...pageHits, ...rowHits];
}
