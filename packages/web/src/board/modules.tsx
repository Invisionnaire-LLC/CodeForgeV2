import type {
  BoardModule,
  InstanceView,
  ModuleIconName,
  ModuleKind,
  Scope,
  ThreadView,
} from "@codeforge/contracts";
import { isModuleKind } from "@codeforge/contracts";
import {
  Bot,
  Box,
  Calendar,
  ChartColumn,
  FileDiff,
  FolderTree,
  Gauge,
  GitPullRequest,
  Globe,
  List,
  ListTodo,
  type LucideIcon,
  MessageSquare,
  PanelLeft,
  Play,
  Plug,
  SquareTerminal,
  Star,
  StickyNote,
  Table,
  Timer,
  Zap,
} from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { useCan } from "../client.tsx";
import { Sidebar } from "../components/Sidebar.tsx";
import type { WorkspaceUi } from "../components/workspace/context.tsx";
import { DiffView } from "../components/workspace/DiffView.tsx";
import { FileBrowser } from "../components/workspace/FileBrowser.tsx";
import { GitControls } from "../components/workspace/GitControls.tsx";
import { ProjectActionsMenu } from "../components/workspace/ProjectActions.tsx";
import type { MessageKey } from "../i18n/en.ts";
import { t } from "../i18n/t.ts";
import { customModuleOf } from "./customModules.ts";

const PreviewPanel = lazy(() =>
  import("../components/workspace/PreviewPanel.tsx").then((m) => ({ default: m.PreviewPanel })),
);

const TerminalDrawer = lazy(() =>
  import("../components/workspace/TerminalDrawer.tsx").then((m) => ({
    default: m.TerminalDrawer,
  })),
);

const UsageGlance = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.UsageGlance })),
);

// The To-do module shares the Usage chunk rather than adding a file to the packages (decision 262).
const TodoPanel = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.TodoPanel })),
);

// Loaded the first time a board shows a module made in CodeForge (decision 319).
const ModuleFrame = lazy(() =>
  import("./ModuleFrame.tsx").then((m) => ({ default: m.ModuleFrame })),
);

const McpPanel = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.McpPanel })),
);
const McpInUse = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.McpInUse })),
);

const SubagentsPanel = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.SubagentsPanel })),
);
const SubagentsRunning = lazy(() =>
  import("../components/UsageDialog.tsx").then((m) => ({ default: m.SubagentsRunning })),
);

/** What every module gets from the thread page it sits on. */
export interface ModuleContext {
  ui: WorkspaceUi;
  thread: ThreadView;
  instance: InstanceView | undefined;
  /** The timeline and composer, which only the thread page can build. */
  chat: ReactNode;
  /** What the chat tile's title bar says of the thread: its project and title (decision 217). */
  chatHead: ReactNode;
  worktreeReady: boolean;
}

/**
 * The module contract (decision 182): a new module is a new entry here, never a change to the
 * board. Sizes and the repeatable rule live in contracts (`MODULE_SPECS`), where the server checks
 * them too.
 */
interface ModuleDef {
  titleKey: MessageKey;
  icon: LucideIcon;
  /** The scope a device needs to use it; without it the tile says so instead. */
  scope?: Scope;
  /** Works on the thread's worktree, so it waits until the worktree exists. */
  needsWorktree: boolean;
  render(ctx: ModuleContext): ReactNode;
  /** What the module shows at the right of its tile's title bar, if anything. */
  head?(ctx: ModuleContext): ReactNode;
}

export const MODULES: Readonly<Record<ModuleKind, ModuleDef>> = {
  chat: {
    titleKey: "module.chat",
    icon: MessageSquare,
    needsWorktree: false,
    render: (ctx) => ctx.chat,
  },
  terminal: {
    titleKey: "module.terminal",
    icon: SquareTerminal,
    scope: "terminal",
    needsWorktree: true,
    render: (ctx) => (
      <Suspense fallback={null}>
        <TerminalDrawer ui={ctx.ui} />
      </Suspense>
    ),
  },
  changes: {
    titleKey: "module.changes",
    icon: FileDiff,
    needsWorktree: true,
    // Reading the changes and committing them are one module (decision 231): the branch, commit
    // and push sit over the diffs and stay put while those scroll.
    render: (ctx) => (
      <div className="flex flex-col">
        <GitControls ui={ctx.ui} />
        <div className="flex-1 min-h-0 overflow-auto">
          <DiffView ui={ctx.ui} />
        </div>
      </div>
    ),
  },
  files: {
    titleKey: "module.files",
    icon: FolderTree,
    needsWorktree: true,
    render: (ctx) => <FileBrowser ui={ctx.ui} />,
  },
  preview: {
    titleKey: "module.preview",
    icon: Globe,
    needsWorktree: true,
    render: (ctx) => (
      <Suspense fallback={null}>
        <PreviewPanel ui={ctx.ui} url={ctx.thread.previewUrl} />
      </Suspense>
    ),
  },
  // The past day's spend, the thread's context and its account's limits (decision 252).
  usage: {
    titleKey: "module.usage",
    icon: Gauge,
    needsWorktree: false,
    render: (ctx) => (
      <Suspense fallback={null}>
        <UsageGlance thread={ctx.thread} instance={ctx.instance} />
      </Suspense>
    ),
  },
  commands: {
    titleKey: "module.commands",
    icon: Play,
    needsWorktree: true,
    render: (ctx) => <ProjectActionsMenu ui={ctx.ui} projectId={ctx.thread.projectId} docked />,
  },
  // The app's sidebar as a tile (decision 191); the shell leaves its own out while this is here.
  projects: {
    titleKey: "module.projects",
    icon: PanelLeft,
    needsWorktree: false,
    render: () => <Sidebar docked />,
  },
  // The folder's TODO.md (decision 240). Reading needs no more than the files do; the panel
  // itself leaves out ticking and adding on a device that may not write files.
  todo: {
    titleKey: "module.todo",
    icon: ListTodo,
    needsWorktree: true,
    render: (ctx) => (
      <Suspense fallback={null}>
        <TodoPanel ui={ctx.ui} projectId={ctx.thread.projectId} />
      </Suspense>
    ),
  },
  // The servers the thread's agent can reach and its calls to them (decision 275).
  mcp: {
    titleKey: "module.mcp",
    icon: Plug,
    needsWorktree: false,
    render: (ctx) => (
      <Suspense fallback={null}>
        <McpPanel ui={ctx.ui} instance={ctx.instance} projectId={ctx.thread.projectId} />
      </Suspense>
    ),
    // "1 in use" while a call to a server runs, as in the design the user picked.
    head: (ctx) => (
      <Suspense fallback={null}>
        <McpInUse ui={ctx.ui} instance={ctx.instance} />
      </Suspense>
    ),
  },
  // The agents the thread's agent started: what each does, its tokens and its end (decision 333).
  subagents: {
    titleKey: "module.subagents",
    icon: Bot,
    needsWorktree: false,
    render: (ctx) => (
      <Suspense fallback={null}>
        <SubagentsPanel ui={ctx.ui} instance={ctx.instance} />
      </Suspense>
    ),
    head: (ctx) => (
      <Suspense fallback={null}>
        <SubagentsRunning ui={ctx.ui} />
      </Suspense>
    ),
  },
};

/** The icons a custom module may pick (decision 319). */
const MODULE_ICON_COMPONENTS: Readonly<Record<ModuleIconName, LucideIcon>> = {
  box: Box,
  chart: ChartColumn,
  list: List,
  notes: StickyNote,
  timer: Timer,
  calendar: Calendar,
  "pull-request": GitPullRequest,
  gauge: Gauge,
  star: Star,
  zap: Zap,
  globe: Globe,
  table: Table,
};

export function moduleTitle(kind: string): string {
  if (isModuleKind(kind)) return t(MODULES[kind].titleKey);
  return customModuleOf(kind)?.name ?? kind;
}

/**
 * The module's icon beside its title (decision 183); unknown kinds get a plain mark. A module made
 * in CodeForge has a small dot, so it reads apart from the ones that ship with the app.
 */
export function ModuleIcon(props: { kind: string; size?: number }) {
  const size = props.size ?? 14;
  if (isModuleKind(props.kind)) {
    const Icon = MODULES[props.kind].icon;
    return <Icon size={size} className="flex-none" aria-hidden="true" />;
  }
  const custom = customModuleOf(props.kind);
  const Icon = custom ? MODULE_ICON_COMPONENTS[custom.icon] : Zap;
  if (!custom) return <Icon size={size} className="flex-none" aria-hidden="true" />;
  return (
    <span className="relative inline-flex flex-none" role="img" aria-label={t("module.yours")}>
      <Icon size={size} aria-hidden="true" />
      <span className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-primary" />
    </span>
  );
}

/** What a module adds to its tile's title bar; nothing where it may not show. */
export function ModuleHead(props: { kind: string; ctx: ModuleContext }) {
  const def = isModuleKind(props.kind) ? MODULES[props.kind] : null;
  const allowed = useCan(def?.scope ?? "read");
  if (!def?.head || !allowed) return null;
  if (def.needsWorktree && !props.ctx.worktreeReady) return null;
  return <>{def.head(props.ctx)}</>;
}

/** One module's content, or a short line saying why it cannot show here. */
export function ModuleBody(props: { module: BoardModule; ctx: ModuleContext }) {
  const kind = props.module.kind;
  const custom = customModuleOf(kind);
  if (custom) {
    return (
      <Suspense fallback={null}>
        <ModuleFrame module={custom} ctx={props.ctx} />
      </Suspense>
    );
  }
  return <CoreModuleBody kind={kind} ctx={props.ctx} />;
}

function CoreModuleBody(props: { kind: string; ctx: ModuleContext }) {
  const { kind } = props;
  const def = isModuleKind(kind) ? MODULES[kind] : null;
  const allowed = useCan(def?.scope ?? "read");
  if (!def || !allowed)
    return (
      <p className="px-2.5 py-2 text-[12px] text-muted-foreground">{t("module.notAvailable")}</p>
    );
  if (def.needsWorktree && !props.ctx.worktreeReady) {
    return (
      <p className="px-2.5 py-2 text-[12px] text-muted-foreground">{t("module.waitingWorktree")}</p>
    );
  }
  return <>{def.render(props.ctx)}</>;
}
