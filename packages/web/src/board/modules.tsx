import type {
  BoardModule,
  InstanceView,
  ModuleKind,
  Scope,
  ThreadView,
} from "@codeforge/contracts";
import { isModuleKind } from "@codeforge/contracts";
import {
  BookOpen,
  FileDiff,
  FolderTree,
  Gauge,
  Globe,
  ListTodo,
  type LucideIcon,
  MessageSquare,
  PanelLeft,
  Play,
  SquareTerminal,
  Zap,
} from "lucide-react";
import { lazy, type ReactNode, Suspense } from "react";
import { useCan } from "../client.tsx";
import { Sidebar } from "../components/Sidebar.tsx";
import { ContextMeter } from "../components/ThreadSettings.tsx";
import { LimitMeters } from "../components/UsageLimits.tsx";
import type { WorkspaceUi } from "../components/workspace/context.tsx";
import { DiffView } from "../components/workspace/DiffView.tsx";
import { FileBrowser } from "../components/workspace/FileBrowser.tsx";
import { GitControls } from "../components/workspace/GitControls.tsx";
import { PreviewPanel } from "../components/workspace/PreviewPanel.tsx";
import { ProjectActionsMenu } from "../components/workspace/ProjectActions.tsx";
import { TodoPanel } from "../components/workspace/TodoPanel.tsx";
import type { MessageKey } from "../i18n/en.ts";
import { t } from "../i18n/t.ts";

const TerminalDrawer = lazy(() =>
  import("../components/workspace/TerminalDrawer.tsx").then((m) => ({
    default: m.TerminalDrawer,
  })),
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
      <div className="changes-module">
        <GitControls ui={ctx.ui} />
        <div className="changes-scroll">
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
    render: (ctx) => <PreviewPanel ui={ctx.ui} url={ctx.thread.previewUrl} />,
  },
  usage: {
    titleKey: "module.usage",
    icon: Gauge,
    needsWorktree: false,
    render: (ctx) => (
      <div className="module-pad">
        {ctx.instance?.limits.length ? (
          <LimitMeters instance={ctx.instance} />
        ) : (
          <p className="small muted">{t("module.usageNone")}</p>
        )}
      </div>
    ),
  },
  context: {
    titleKey: "module.context",
    icon: BookOpen,
    needsWorktree: false,
    render: (ctx) => (
      <div className="module-pad">
        {ctx.thread.context ? (
          <ContextMeter thread={ctx.thread} />
        ) : (
          <p className="small muted">{t("module.contextNone")}</p>
        )}
      </div>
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
    render: (ctx) => <TodoPanel ui={ctx.ui} />,
  },
};

export function moduleTitle(kind: string): string {
  return isModuleKind(kind) ? t(MODULES[kind].titleKey) : kind;
}

/** The module's icon beside its title (decision 183); unknown kinds get a plain mark. */
export function ModuleIcon(props: { kind: string; size?: number }) {
  const Icon = isModuleKind(props.kind) ? MODULES[props.kind].icon : Zap;
  return <Icon size={props.size ?? 14} className="icon" aria-hidden="true" />;
}

/** One module's content, or a short line saying why it cannot show here. */
export function ModuleBody(props: { module: BoardModule; ctx: ModuleContext }) {
  const kind = props.module.kind;
  const def = isModuleKind(kind) ? MODULES[kind] : null;
  const allowed = useCan(def?.scope ?? "read");
  if (!def || !allowed) return <p className="small muted module-pad">{t("module.notAvailable")}</p>;
  if (def.needsWorktree && !props.ctx.worktreeReady) {
    return <p className="small muted module-pad">{t("module.waitingWorktree")}</p>;
  }
  return <>{def.render(props.ctx)}</>;
}
