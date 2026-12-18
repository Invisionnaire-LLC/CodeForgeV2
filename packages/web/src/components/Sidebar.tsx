import type { InstanceId, ProjectView, StartIn, ThreadView } from "@codeforge/contracts";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Ellipsis,
  Eraser,
  Eye,
  Folder,
  FolderOpen,
  FolderPlus,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Trash2,
  UsersRound,
} from "lucide-react";
import {
  type CSSProperties,
  lazy,
  type MouseEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { TILE_HEAD, TILE_TITLE } from "../board/tile.ts";
import { useSides } from "../board/useSides.ts";
import { useCan, useClient, useShell } from "../client.tsx";
import { useAction, useRegistry } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { AccountIcon } from "./AccountIcon.tsx";
import { AddProjectDialog, type NewThreadFrom } from "./AddProject.tsx";
import { shortAge, useNow } from "./age.ts";
import { ContextMenu, type ContextMenuItem } from "./ContextMenu.tsx";
import { copyText } from "./copyText.ts";
import { defaultAccount } from "./newThreadAccount.ts";
import { Picker } from "./Picker.tsx";
import { newThreadLabel, projectLabel } from "./projectLabel.ts";
import { StatusDot } from "./StatusDot.tsx";
import { useServerSettings } from "./settings/serverSettings.ts";
import { SETTLED_FIRST, SETTLED_STEP, shelfRows, sidebarLists } from "./sidebarThreads.ts";
import {
  clearSettled,
  deleteSettled,
  deleteThread,
  moveThreadItems,
  promoteThread,
  regenerateTitle,
  renameProject,
  renameThread,
  useRetitling,
  useSettleThread,
} from "./threadActions.ts";
import { useDisplayPrefs } from "./useDisplayPrefs.ts";
import { useTopbarSlot } from "./useTopbarSlot.ts";

// Opened from the account menu's eye; it brings the account form with it, so it loads on demand.
const AccountDialog = lazy(() =>
  import("./settings/AccountDialog.tsx").then((m) => ({ default: m.AccountDialog })),
);

// "Add Claude account" brings the sign-in terminal with it, so it too loads on demand.
const AddClaudeAccount = lazy(() =>
  import("./settings/AddClaudeAccount.tsx").then((m) => ({ default: m.AddClaudeAccount })),
);

// A project's settings come with the Settings window, whose rows they share (decision 349).
const ProjectSettingsDialog = lazy(() =>
  import("./settings/SettingsDialog.tsx").then((m) => ({ default: m.ProjectSettingsDialog })),
);

const NEW_THREAD_KEY = "codeforge.newThreadAccount";
/** The projects this browser has folded away; every project starts open (decision 185). */
const COLLAPSED_KEY = "codeforge.collapsedProjects";

/** A set of project ids this browser remembers, with a toggle for one of them. */
function useProjectSet(key: string): [ReadonlySet<string>, (projectId: string) => void] {
  const [ids, setIds] = useState<ReadonlySet<string>>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
    } catch {
      return new Set();
    }
  });
  const toggle = (projectId: string) =>
    setIds((current) => {
      const next = new Set(current);
      if (!next.delete(projectId)) next.add(projectId);
      localStorage.setItem(key, JSON.stringify([...next]));
      return next;
    });
  return [ids, toggle];
}

/**
 * This browser's account for new threads (05): "same" follows the open thread. A stored account
 * that no longer exists reads as "same" but is kept, in case it comes back.
 */
function useNewThreadAccount(): [string, (value: string) => void] {
  const [value, setValue] = useState(() => localStorage.getItem(NEW_THREAD_KEY) ?? "same");
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === NEW_THREAD_KEY) setValue(e.newValue ?? "same");
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  return [
    value,
    (next) => {
      localStorage.setItem(NEW_THREAD_KEY, next);
      setValue(next);
    },
  ];
}

/**
 * The logo of the thread's account at the head of its row, so threads on different accounts are
 * told apart at a glance (05, decisions 183 and 321), with the account's mark on its lower corner
 * (decision 251) and, while the thread is doing or wants something, its status on the upper one.
 * An account that is gone gets the plain logo.
 */
function ThreadIcon(props: { thread: ThreadView; settled: boolean }) {
  const instance = useShell((s) => s.instances.find((i) => i.id === props.thread.instanceId));
  const { status } = props.thread;
  return (
    // `data-provider` names the agent (claude, codex, acp:<agent>), so a theme can draw each
    // provider its own way (decision 377).
    <span
      data-cf="thread-icon"
      data-provider={instance?.kind ?? ""}
      className="relative inline-flex flex-none"
    >
      <span className={cn("inline-flex", props.settled && "opacity-55")}>
        {instance ? (
          <AccountIcon account={instance} size={16} />
        ) : (
          <ProviderIcon kind="" size={16} />
        )}
      </span>
      {status === "idle" ? (
        <span className="sr-only">{t("status.idle")}</span>
      ) : (
        <StatusDot status={status} className="absolute -top-[3px] -right-[3px]" />
      )}
    </span>
  );
}

/**
 * A thread in the rail: the logo of the agent it runs on, over the account's colour when it has
 * one (decision 220). An agent without a logo, or an account that is gone, gets the plain one.
 */
function RailBadge(props: { instanceId: string; settled: boolean }) {
  const instance = useShell((s) => s.instances.find((i) => i.id === props.instanceId));
  return (
    <span
      className={cn(
        "grid size-[26px] place-items-center rounded-[7px]",
        props.settled && "opacity-55",
      )}
      style={
        instance?.accentColor
          ? { background: `color-mix(in srgb, ${instance.accentColor} 35%, transparent)` }
          : undefined
      }
    >
      {instance ? <AccountIcon account={instance} size={18} /> : <ProviderIcon kind="" size={18} />}
    </span>
  );
}

/**
 * The fixed sidebar's frame beside the page: a container like the board's tiles (decision 216),
 * across the top of a narrow window.
 */
const SIDEBAR_FRAME =
  "my-1.5 ml-1.5 w-(--sidebar-width) shrink-0 rounded-sm bg-(--sidebar) [box-shadow:0_0_0_1px_var(--card-border)] narrow:mx-1.5 narrow:mb-0 narrow:max-h-[40vh] narrow:w-auto [.sidebar-hidden>&]:hidden " +
  // Beside an artifact it runs edge to edge, with a line and no card around it (decision 360).
  "[.artifacts-open>&]:m-0 [.artifacts-open>&]:rounded-none [.artifacts-open>&]:border-r [.artifacts-open>&]:border-border [.artifacts-open>&]:[box-shadow:none] narrow:[.artifacts-open>&]:hidden";

/** Something needed the user's eyes since a client last showed the thread. */
function UnreadDot(props: { className?: string }) {
  return (
    <span
      className={cn("size-[7px] flex-none rounded-full bg-primary", props.className)}
      role="img"
      aria-label={t("sidebar.unread")}
    />
  );
}

/** A project's threads, and the pinned ones: one column, or in the rail a column of logos. */
function threadListClass(rail: boolean): string {
  return cn("m-0 list-none p-0", rail && "flex flex-col items-center gap-0.5 narrow:flex-row");
}

/** In the rail a hairline parts one project's threads from the next. */
function projectGroupClass(rail: boolean): string {
  return cn(
    "group/project mt-2.5",
    rail &&
      "mt-1.5 pt-1.5 [&+&]:border-t [&+&]:border-border narrow:m-0 narrow:px-1.5 narrow:py-0 narrow:[&+&]:border-t-0 narrow:[&+&]:border-l",
  );
}

/** Folds the fixed sidebar to a rail of icons, or opens it again (decision 220). */
function toggleRail() {
  const prefs = useDisplayPrefs.getState();
  prefs.setSidebarRail(!prefs.sidebarRail);
}

/** Something needed the user's eyes since a client last showed the thread (03, unread). */
const isUnread = (thread: ThreadView) =>
  thread.attentionAt !== null && (thread.lastReadAt ?? 0) < thread.attentionAt;

/**
 * One thread in the list. Under the pointer it offers Settle and Pin; a right-click (or the menu
 * key) opens the rest: rename, copy, delete (decisions 214 and 215). In the rail it is only its
 * agent's logo, with the same menu (decision 220).
 */
function ThreadRow(props: {
  thread: ThreadView;
  active: boolean;
  now: number;
  rail?: boolean;
  /** Outside its project's list the row names its project in its tooltip. */
  showProject?: boolean;
  /** Makes a thread in this row's project; absent where the row is outside its project's list. */
  onNewThread?: (() => void) | undefined;
  /** Drawn under the thread whose agent started it, which is the row above (decision 381). */
  child?: boolean;
}) {
  const { thread } = props;
  const client = useClient();
  const admin = useCan("admin");
  const navigate = useNavigate();
  const settle = useSettleThread();
  const projects = useShell((s) => s.projects);
  const project = projects[thread.projectId];
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const unread = isUnread(thread) && !props.active;
  const settled = thread.settledAt !== null;
  const retitling = useRetitling((s) => s.ids.has(thread.id));
  // Only some agents answer a question outside the thread (decision 349).
  const canRetitle = useShell(
    (s) => s.instances.find((i) => i.id === thread.instanceId)?.capabilities.oneShot === true,
  );
  // A light runs round the row while the agent works (decision 322).
  const running = thread.status === "running";
  const pin = () =>
    void client.command("thread.setPinned", { threadId: thread.id, pinned: !thread.pinned });
  const settleLabel = settled ? t("sidebar.unsettle") : t("sidebar.settle");
  const folder = thread.worktree?.state === "ready" ? thread.worktree.path : project?.rootPath;
  const items: ContextMenuItem[] = [
    ...(props.onNewThread && project
      ? [
          {
            id: "new",
            label: newThreadLabel(project),
            icon: <Plus size={14} />,
            run: props.onNewThread,
          },
        ]
      : []),
    {
      id: "pin",
      label: thread.pinned ? t("thread.unpin") : t("thread.pin"),
      icon: thread.pinned ? <PinOff size={14} /> : <Pin size={14} />,
      run: pin,
    },
    {
      id: "settle",
      label: settleLabel,
      icon: settled ? <RotateCcw size={14} /> : <Check size={14} />,
      run: () => settle(thread),
    },
    {
      id: "rename",
      label: t("thread.rename"),
      icon: <Pencil size={14} />,
      separated: true,
      run: () => void renameThread(client, thread),
    },
    {
      id: "regenerate-title",
      label: t("thread.regenerateTitle"),
      icon: <Sparkles size={14} />,
      disabled: !canRetitle || retitling,
      ...(canRetitle ? {} : { detail: t("thread.regenerateTitleUnsupported") }),
      run: () => void regenerateTitle(client, thread.id),
    },
    {
      id: "copy-title",
      label: t("thread.copyTitle"),
      icon: <Copy size={14} />,
      run: () => void copyText(thread.title),
    },
    ...(folder
      ? [
          {
            id: "copy-path",
            label: t("thread.copyPath"),
            icon: <Copy size={14} />,
            run: () => void copyText(folder),
          },
        ]
      : []),
    // A thread without a project can become one, once its folder is there.
    ...(admin && project?.scratch && thread.worktree?.state === "ready"
      ? [
          {
            id: "promote",
            label: t("thread.promote"),
            icon: <FolderPlus size={14} />,
            run: () => void promoteThread(client, thread),
          },
          ...moveThreadItems(client, thread, projects),
        ]
      : []),
    ...(admin
      ? [
          {
            id: "delete",
            label: t("thread.delete"),
            icon: <Trash2 size={14} />,
            danger: true,
            separated: true,
            run: () =>
              void deleteThread(client, thread).then((gone) => {
                if (gone && props.active) void navigate({ to: "/" });
              }),
          },
        ]
      : []),
  ];
  const openMenu = (e: MouseEvent<HTMLLIElement>) => {
    e.preventDefault();
    // The keyboard's menu key gives no pointer position: open under the row instead.
    const box = e.currentTarget.getBoundingClientRect();
    setMenuAt(
      e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: box.left + 24, y: box.bottom },
    );
  };
  const menu = menuAt && (
    <ContextMenu
      at={menuAt}
      label={t("sidebar.threadMenu", { title: thread.title })}
      items={items}
      onClose={closeMenu}
    />
  );
  if (props.rail) {
    return (
      <li className="rail-item" onContextMenu={openMenu}>
        <Link
          to="/thread/$threadId"
          params={{ threadId: thread.id }}
          className={cn(
            "relative grid size-[34px] place-items-center rounded-sm text-muted-foreground",
            running && "thread-running",
            props.active ? "bg-secondary text-foreground" : "hover:bg-accent hover:text-foreground",
          )}
          aria-current={props.active ? "page" : undefined}
          title={
            project
              ? t("sidebar.railThread", { title: thread.title, project: projectLabel(project) })
              : thread.title
          }
        >
          {running && <RunningTrace />}
          <RailBadge instanceId={thread.instanceId} settled={settled} />
          <span className="sr-only">{thread.title}</span>
          {/* Only a thread that is doing something, or wants something, carries a mark. */}
          {thread.status !== "idle" && (
            <StatusDot status={thread.status} className="absolute right-[3px] bottom-[3px]" />
          )}
          {unread && <UnreadDot className="absolute top-[3px] right-[3px]" />}
        </Link>
        {menu}
      </li>
    );
  }
  return (
    <li className="group/thread relative flex items-center" onContextMenu={openMenu}>
      <Link
        data-cf="thread"
        data-state={thread.status}
        data-child={props.child ? "" : undefined}
        to="/thread/$threadId"
        params={{ threadId: thread.id }}
        className={cn(
          "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-sm pr-2 text-[13px] text-inherit no-underline group-focus-within/thread:pr-14 group-hover/thread:pr-14",
          running && "thread-running",
          // Under a project the logo lines up with its folder.
          props.showProject ? "pl-[9px]" : props.child ? "pl-[44px]" : "pl-[26px]",
          props.active ? "bg-secondary" : "hover:bg-accent",
        )}
        aria-current={props.active ? "page" : undefined}
        title={
          props.showProject && project
            ? t("sidebar.railThread", { title: thread.title, project: projectLabel(project) })
            : undefined
        }
      >
        {running && <RunningTrace />}
        <ThreadIcon thread={thread} settled={settled} />
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            settled && "text-muted-foreground",
            unread && "font-bold",
            retitling && "animate-pulse",
          )}
        >
          {thread.title}
        </span>
        {unread && <UnreadDot />}
        {thread.worktree?.branch && (
          <span
            className="text-[12px] text-muted-foreground flex-none font-mono max-w-[35%] overflow-hidden text-ellipsis whitespace-nowrap"
            title={thread.worktree.path}
          >
            {thread.worktree.branch}
          </span>
        )}
        <span
          className={cn(
            "min-w-[22px] flex-none text-right text-[12px] text-muted-foreground tabular-nums group-focus-within/thread:hidden group-hover/thread:hidden",
            thread.pinned && "invisible",
          )}
        >
          {shortAge(thread.lastActivityAt, props.now)}
        </span>
      </Link>
      <span className="absolute top-1 right-1 flex">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="invisible group-focus-within/thread:visible group-hover/thread:visible"
          aria-label={settleLabel}
          title={settleLabel}
          onClick={() => settle(thread)}
        >
          {settled ? (
            <RotateCcw size={13} aria-hidden="true" />
          ) : (
            <Check size={14} aria-hidden="true" />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="invisible aria-pressed:visible group-focus-within/thread:visible group-hover/thread:visible"
          aria-pressed={thread.pinned}
          aria-label={thread.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
          title={thread.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
          onClick={pin}
        >
          <Pin size={13} aria-hidden="true" fill={thread.pinned ? "currentColor" : "none"} />
        </Button>
      </span>
      {menu}
    </li>
  );
}

/**
 * The threads the user put away, from every project, as one shelf at the sidebar's foot
 * (decision 224): closed until this device opens it, the latest settled first. The thread on
 * screen is listed even while it is closed, and a search lists every match. The rail has no
 * shelf: of the settled threads only the open one shows there.
 */
function SettledShelf(props: {
  threads: ThreadView[];
  activeThreadId?: string;
  searching: boolean;
  rail: boolean;
  now: number;
}) {
  const open = useDisplayPrefs((s) => s.settledOpen);
  const setOpen = useDisplayPrefs((s) => s.setSettledOpen);
  const [limit, setLimit] = useState(SETTLED_FIRST);
  const client = useClient();
  const admin = useCan("admin");
  const canRun = useCan("run");
  const navigate = useNavigate();
  const leave = (gone: Set<string>) => {
    if (props.activeThreadId && gone.has(props.activeThreadId)) void navigate({ to: "/" });
  };
  const clearAll = () => void clearSettled(client, props.threads).then(leave);
  const deleteAll = () => void deleteSettled(client, props.threads).then(leave);
  const any = props.threads.length > 0;
  useAction("threads.clearSettled", clearAll, { enabled: canRun && any });
  useAction("threads.deleteSettled", deleteAll, { enabled: admin && any });
  const expanded = !props.rail && (props.searching || open);
  const rows = shelfRows(props.threads, {
    expanded,
    limit: props.searching ? props.threads.length : limit,
    activeId: props.activeThreadId,
  });
  if (props.threads.length === 0 || (props.rail && rows.length === 0)) return null;
  const unread = props.threads.some(
    (thread) => isUnread(thread) && thread.id !== props.activeThreadId,
  );
  const hidden = expanded && !props.searching ? props.threads.length - rows.length : 0;
  return (
    <section
      className={cn(
        "max-h-[45%] flex-none overflow-y-auto border-t border-border px-2 py-1",
        props.rail && "px-0 py-1.5 [scrollbar-width:none]",
      )}
      aria-label={t("sidebar.settled")}
    >
      {!props.rail && (
        <div className="group/shelf sticky -top-1 z-1 flex items-center rounded-sm bg-card">
          <button
            type="button"
            className="flex h-[26px] min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm border-0 bg-transparent pr-1.5 pl-[9px] text-left text-[12px] text-muted-foreground hover:text-foreground"
            aria-expanded={expanded}
            onClick={() => setOpen(!open)}
          >
            {expanded ? (
              <ChevronDown size={13} className="flex-none" aria-hidden="true" />
            ) : (
              <ChevronRight size={13} className="flex-none" aria-hidden="true" />
            )}
            <span>{t("sidebar.settled")}</span>
            <span className="font-normal tabular-nums opacity-70">{props.threads.length}</span>
            {unread && <UnreadDot />}
          </button>
          {canRun && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 flex-none text-muted-foreground opacity-0 group-hover/shelf:opacity-100 focus-visible:opacity-100 hover:text-foreground"
              title={t("sidebar.clearSettled")}
              aria-label={t("sidebar.clearSettled")}
              onClick={clearAll}
            >
              <Eraser size={13} aria-hidden="true" />
            </Button>
          )}
          {admin && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="mr-0.5 size-6 flex-none text-muted-foreground opacity-0 group-hover/shelf:opacity-100 focus-visible:opacity-100 hover:text-destructive"
              title={t("sidebar.deleteSettled")}
              aria-label={t("sidebar.deleteSettled")}
              onClick={deleteAll}
            >
              <Trash2 size={13} aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
      {rows.length > 0 && (
        <ul className={threadListClass(props.rail)}>
          {rows.map((thread) => (
            <ThreadRow
              key={thread.id}
              rail={props.rail}
              showProject
              thread={thread}
              active={thread.id === props.activeThreadId}
              now={props.now}
            />
          ))}
        </ul>
      )}
      {hidden > 0 && (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="block mt-0.5 mr-0 mb-1 ml-6.5"
          onClick={() => setLimit(limit + SETTLED_STEP)}
        >
          {t("sidebar.settledMore", { count: hidden })}
        </Button>
      )}
    </section>
  );
}

function ProjectGroup(props: {
  project: ProjectView;
  /** The project's threads in play, latest activity first. */
  threads: ThreadView[];
  activeThreadId?: string;
  /** The account a plain "New thread" asks for: picked on purpose, or a hint (decision 246). */
  from: NewThreadFrom;
  /** Where new threads start when the project does not say. */
  serverStartIn: StartIn | null;
  /** The project of the open thread (or the first one): Mod+N makes a thread here. */
  current: boolean;
  /** Folded away: only the open thread, if it is here, still shows. */
  collapsed: boolean;
  onToggle(): void;
  /** The sidebar is a rail: only the threads, each as its agent's logo (decision 220). */
  rail: boolean;
  now: number;
}) {
  const admin = useCan("admin");
  const client = useClient();
  const navigate = useNavigate();
  const { project } = props;

  const instances = useShell((s) => s.instances);
  // The project's menu floats under its button, over the threads (decision 306).
  const [menuAt, setMenuAt] = useState<{
    x: number;
    y: number;
    align: "start" | "end";
  } | null>(null);
  const closeMenu = useCallback(() => setMenuAt(null), []);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The project's own setting, else the server's (decision 246).
  const startIn = project.threadDefaults?.startIn ?? props.serverStartIn;

  async function newThread(
    instanceId: InstanceId | null,
    where: "default" | "project" = "default",
  ) {
    setMenuAt(null);
    // The server decides the rest from the defaults (decision 246).
    const result = await client.command("thread.create", {
      projectId: project.id,
      ...(instanceId ? { instanceId } : props.from),
      ...(where === "project" ? { binding: { kind: "project-root" as const } } : {}),
    });
    if (result.status === "rejected") {
      window.alert(errorText(result.error.code));
      return;
    }
    const threadId = result.status === "accepted" ? result.createdIds[0] : undefined;
    if (threadId) await navigate({ to: "/thread/$threadId", params: { threadId } });
  }

  useAction("thread.new", () => void newThread(null), { enabled: props.current });
  useAction("thread.newNoProject", () => void newThread(null), { enabled: project.scratch });
  const canRun = useCan("run");
  useAction("project.rename", () => void renameProject(client, project), {
    enabled: props.current && canRun && !project.scratch,
  });
  useAction("project.settings", () => setSettingsOpen(true), {
    enabled: props.current && admin,
  });

  /**
   * The project's menu, in groups under quiet headings: a thread on each account, then the
   * project itself. Each row has an icon and names its account in quotes
   * (decision 306).
   */
  function projectMenuItems(): ContextMenuItem[] {
    const items: ContextMenuItem[] = instances.map((instance, index) => ({
      id: `new-${instance.id}`,
      label: t("sidebar.accountQuoted", { provider: instance.label }),
      ariaLabel: t("sidebar.newThreadWith", { provider: instance.label }),
      icon: <AccountIcon account={instance} size={14} />,
      ...(index === 0 ? { heading: t("sidebar.menuNewThread") } : {}),
      disabled: !instance.available || !instance.enabled,
      ...(!instance.available && instance.detail
        ? { detail: instance.detail }
        : instance.available && !instance.enabled
          ? { detail: t("sidebar.accountOff") }
          : {}),
      run: () => void newThread(instance.id),
    }));
    const own: ContextMenuItem[] = [];
    if (startIn === "worktree" && !project.scratch)
      own.push({
        id: "project-folder",
        label: t("sidebar.newThreadProjectFolder"),
        icon: <FolderOpen size={14} />,
        run: () => void newThread(null, "project"),
      });
    // "No project" is the server's own: it keeps its name, and stays.
    if (canRun && !project.scratch)
      own.push({
        id: "rename",
        label: t("project.rename"),
        icon: <Pencil size={14} />,
        run: () => void renameProject(client, project),
      });
    if (admin)
      own.push({
        id: "settings",
        label: t("project.settings"),
        icon: <Settings size={14} />,
        run: () => setSettingsOpen(true),
      });
    if (admin && !project.scratch)
      own.push({
        id: "remove",
        label: t("sidebar.removeProject", { project: projectLabel(project) }),
        icon: <Trash2 size={14} />,
        danger: true,
        run: () => void remove(),
      });
    const [first, ...rest] = own;
    if (first)
      items.push({ ...first, separated: true, heading: t("sidebar.menuProject") }, ...rest);
    return items;
  }

  async function remove() {
    if (!window.confirm(t("sidebar.removeConfirm", { project: projectLabel(project) }))) return;
    await client.command("project.remove", { projectId: project.id });
  }

  // Only threads in play are listed here: the settled ones share a shelf at the sidebar's foot
  // (decision 224).
  const shown = props.collapsed
    ? props.threads.filter((thread) => thread.id === props.activeThreadId)
    : props.threads;

  if (props.rail) {
    // A pinned thread shows once in the rail, among the pinned ones at its top.
    const rows = shown.filter((thread) => !thread.pinned);
    if (rows.length === 0) return null;
    return (
      <section className={projectGroupClass(true)} aria-label={projectLabel(project)}>
        <ul className={threadListClass(true)}>
          {rows.map((thread) => (
            <ThreadRow
              key={thread.id}
              rail
              thread={thread}
              active={thread.id === props.activeThreadId}
              now={props.now}
              onNewThread={() => void newThread(null)}
            />
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section className={projectGroupClass(false)} aria-label={projectLabel(project)}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the same menu is on the More button */}
      <div
        className="flex items-center justify-between gap-0.5 min-h-7"
        onContextMenu={(e) => {
          e.preventDefault();
          const box = e.currentTarget.getBoundingClientRect();
          setMenuAt({
            x: e.clientX || box.left + 24,
            y: e.clientY || box.bottom,
            align: "start",
          });
        }}
      >
        <button
          type="button"
          data-cf="project"
          className="py-0 px-1.5 font-medium text-[13px] text-foreground overflow-hidden text-ellipsis whitespace-nowrap flex items-center gap-1.5 min-w-0 flex-1 h-7 border-0 rounded-sm bg-transparent [font-family:inherit] text-left cursor-pointer hover:text-foreground"
          title={project.rootPath}
          aria-expanded={!props.collapsed}
          onClick={props.onToggle}
        >
          {props.collapsed ? (
            <ChevronRight
              size={14}
              className="flex-none text-muted-foreground"
              aria-hidden="true"
            />
          ) : (
            <ChevronDown size={14} className="flex-none text-muted-foreground" aria-hidden="true" />
          )}
          {props.collapsed ? (
            <Folder size={16} className="flex-none" aria-hidden="true" />
          ) : (
            <FolderOpen size={16} className="flex-none" aria-hidden="true" />
          )}
          <span className="overflow-hidden text-ellipsis">{projectLabel(project)}</span>
          {props.threads.length > 0 && (
            <span className="font-normal tabular-nums text-muted-foreground">
              {props.threads.length}
            </span>
          )}
        </button>
        <span
          className={cn(
            "flex gap-0.5 opacity-0 [transition:opacity_120ms] focus-within:opacity-100 group-hover/project:opacity-100",
            menuAt !== null && "opacity-100",
          )}
        >
          {/* Plus makes the thread straight away, on the account new threads use here; the
              other accounts, a new branch and the project's own settings are under More. */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => void newThread(null)}
            aria-label={newThreadLabel(project)}
            title={newThreadLabel(project)}
          >
            <Plus size={15} aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={(e) => {
              if (menuAt) return setMenuAt(null);
              const box = e.currentTarget.getBoundingClientRect();
              setMenuAt({ x: box.right, y: box.bottom + 4, align: "end" });
            }}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            aria-label={t("sidebar.projectMenu", { project: projectLabel(project) })}
            title={t("sidebar.projectMenu", { project: projectLabel(project) })}
          >
            <Ellipsis size={15} aria-hidden="true" />
          </Button>
        </span>
      </div>
      {menuAt && (
        <ContextMenu
          at={menuAt}
          align={menuAt.align}
          label={t("sidebar.projectMenu", { project: projectLabel(project) })}
          onClose={closeMenu}
          items={projectMenuItems()}
        />
      )}
      {settingsOpen && (
        <Suspense fallback={null}>
          <ProjectSettingsDialog project={project} onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
      {props.collapsed ? null : props.threads.length === 0 ? (
        <p className="text-muted-foreground text-[12px] m-0 pt-0.5 pr-2 pb-1.5 pl-6.5">
          {t("sidebar.noThreads")}
        </p>
      ) : null}
      {shown.length > 0 && (
        <ul className={threadListClass(false)}>
          {shown.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              active={thread.id === props.activeThreadId}
              now={props.now}
              onNewThread={() => void newThread(null)}
              child={shown.some((t) => t.id === thread.parentThreadId)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The projects and their threads. `docked` draws it inside a board tile (decision 191), which
 * supplies the frame and the title.
 */
export function Sidebar(props: { docked?: boolean }) {
  const admin = useCan("admin");
  const projects = useShell((s) => s.projects);
  const threads = useShell((s) => s.threads);
  const loaded = useShell((s) => s.loaded);
  const params = useParams({ strict: false }) as { threadId?: string };
  const [adding, setAdding] = useState(false);
  // The account whose dialog is open (decision 226).
  const [viewing, setViewing] = useState<string | null>(null);
  const [addingAccount, setAddingAccount] = useState(false);
  const instances = useShell((s) => s.instances);
  const [newThreadAccount, setNewThreadAccount] = useNewThreadAccount();
  const openInstance = params.threadId
    ? threads[params.threadId as ThreadView["id"]]?.instanceId
    : undefined;
  // A named account in the top bar is picked on purpose; "same" leaves it to the defaults, with
  // the open thread's account as the hint (decision 246).
  const picked = instances.some((i) => i.id === newThreadAccount)
    ? (newThreadAccount as InstanceId)
    : null;
  const pickedAccount = instances.find((i) => i.id === picked);
  const from: NewThreadFrom = picked
    ? { instanceId: picked }
    : openInstance
      ? { openInstanceId: openInstance }
      : {};
  const { settings } = useServerSettings();
  const serverDefault = settings?.newThreadModel ?? null;
  const defaultAccountId = serverDefault?.instanceId;
  const defaultModel = instances
    .find((i) => i.id === defaultAccountId)
    ?.catalog?.models.find((m) => m.id === serverDefault?.model);

  // Folded to a rail (decision 220): this device's choice, for the fixed sidebar only. A tile
  // on the board sizes the docked one.
  const rail = useDisplayPrefs((s) => s.sidebarRail) && !props.docked;
  const hidden = useSides((s) => s.hidden.left);
  useAction("view.sidebarRail", toggleRail, { enabled: !props.docked && !hidden });
  // The rail has no search field, so nothing typed before it folded filters it.
  const [typed, setQuery] = useState("");
  const query = rail ? "" : typed;
  const now = useNow();
  // The palette's own action, so the button and Mod+N make the same thread (S71).
  const newThread = useRegistry((s) => s.handlers["thread.new"]?.at(-1));
  const openUsage = useRegistry((s) => s.handlers["usage.open"]?.at(-1));
  const tools = useTopbarSlot((s) => s.tools);
  const [collapsed, toggleCollapsed] = useProjectSet(COLLAPSED_KEY);
  // A settled thread leaves the Pinned list too; it is back there once it is brought back.
  const pinned = useMemo(
    () =>
      Object.values(threads)
        .filter((t) => t.pinned && t.settledAt === null)
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [threads],
  );
  // Each project's threads in play, and every project's settled ones for the shelf at the
  // sidebar's foot (decision 224).
  const { groups, settled } = useMemo(() => {
    const needle = query.trim().toLowerCase();
    // Search matches a thread's title or its project's name (10, search threads).
    const matches = (thread: ThreadView) =>
      !needle ||
      thread.title.toLowerCase().includes(needle) ||
      (projects[thread.projectId]?.name.toLowerCase().includes(needle) ?? false);
    const lists = sidebarLists(Object.values(threads).filter(matches));
    return {
      groups: Object.values(projects)
        // "No project" comes after the projects, wherever it was made.
        .sort((a, b) => Number(a.scratch) - Number(b.scratch) || a.sortOrder - b.sortOrder)
        .map((project) => ({ project, threads: lists.inPlay.get(project.id) ?? [] }))
        .filter((g) => !needle || g.threads.length > 0),
      settled: lists.settled,
    };
  }, [projects, threads, query]);

  // Thread order as the sidebar shows it, for previous/next and Mod+1…9 (14).
  const navigate = useNavigate();
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    // Settled threads are out of the way: previous, next and Mod+1…9 step over them.
    const inPlay = groups.flatMap((g) => g.threads);
    return [...(query ? [] : pinned), ...inPlay].filter((thread) => {
      if (seen.has(thread.id)) return false;
      seen.add(thread.id);
      return true;
    });
  }, [pinned, groups, query]);
  const open = (thread: ThreadView | undefined) =>
    thread && void navigate({ to: "/thread/$threadId", params: { threadId: thread.id } });
  const here = ordered.findIndex((thread) => thread.id === params.threadId);
  useAction("thread.previous", () => open(ordered[here - 1]), { enabled: here > 0 });
  useAction("thread.next", () => open(ordered[here + 1]), {
    enabled: ordered.length > 0 && here < ordered.length - 1,
  });
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
    // biome-ignore lint/correctness/useHookAtTopLevel: a fixed count of calls, always in this order
    useAction(`thread.jump${n}`, () => open(ordered[n - 1]), { enabled: ordered.length >= n });
  }
  useAction("threads.search", () => {
    // The rail has no search field: open the sidebar first.
    if (rail) flushSync(() => useDisplayPrefs.getState().setSidebarRail(false));
    document.getElementById("thread-search")?.focus();
  });
  useAction("project.add", () => setAdding(true), { enabled: admin });
  useAction("account.view", () => setViewing(openInstance ?? null), {
    enabled: openInstance !== undefined,
  });
  // Another Claude sign-in needs Claude on this server and an admin to add it (decision 248).
  const canAddClaude = admin && instances.some((i) => i.kind === "claude" && i.available);
  useAction("account.addClaude", () => setAddingAccount(true), { enabled: canAddClaude });
  const currentProject =
    (params.threadId ? threads[params.threadId as ThreadView["id"]]?.projectId : undefined) ??
    groups[0]?.project.id;
  // What a new thread starts on unless an account is picked: the menu checks it (decision 249).
  const fallsTo = defaultAccount({
    project: currentProject ? projects[currentProject]?.defaultInstanceId : null,
    server: defaultAccountId,
    open: openInstance,
    instances,
  });

  return (
    <nav
      data-cf="sidebar"
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        props.docked ? "flex-1" : SIDEBAR_FRAME,
        rail && "narrow:flex-row narrow:items-center",
      )}
      aria-label={t("sidebar.projects")}
    >
      {!props.docked && (
        // The fixed sidebar names itself as a board tile does; in a tile, the tile's head does.
        <div
          data-cf="tile-head"
          className={cn(TILE_HEAD, rail && "justify-center p-0 narrow:border-b-0 narrow:px-1.5")}
        >
          {!rail && (
            <span data-cf="tile-title" className={cn(TILE_TITLE, "flex-1")}>
              <PanelLeft size={14} className="flex-none" aria-hidden="true" />
              {t("module.projects")}
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={rail ? t("sidebar.expand") : t("sidebar.collapse")}
            title={rail ? t("sidebar.expand") : t("sidebar.collapse")}
            onClick={toggleRail}
          >
            {rail ? (
              <PanelLeftOpen size={15} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={15} aria-hidden="true" />
            )}
          </Button>
        </div>
      )}
      <div
        className={cn(
          "flex items-center gap-0.5 px-2 pt-2 pb-1",
          rail && "justify-center px-0 pt-1.5 pb-0 narrow:p-0",
        )}
      >
        {!rail && (
          <label
            data-cf="search"
            className="flex h-[30px] min-w-0 flex-1 cursor-text items-center gap-2 rounded-sm px-2 text-muted-foreground focus-within:bg-accent hover:bg-accent has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-ring"
          >
            <Search size={15} className="flex-none" aria-hidden="true" />
            <input
              id="thread-search"
              type="search"
              className="flex-1 min-w-0 p-0 border-0 outline-none bg-transparent text-foreground [font:13px_var(--font-ui)] placeholder:text-muted-foreground"
              value={query}
              placeholder={t("sidebar.searchPlaceholder")}
              aria-label={t("sidebar.search")}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setQuery("");
              }}
            />
          </label>
        )}
        {admin && !rail && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("sidebar.addProject")}
            title={t("sidebar.addProject")}
            onClick={() => setAdding(true)}
          >
            <FolderPlus size={16} aria-hidden="true" />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("action.newThread")}
          title={t("action.newThread")}
          disabled={!newThread}
          onClick={() => newThread?.run()}
        >
          <SquarePen size={16} aria-hidden="true" />
        </Button>
      </div>
      {adding && <AddProjectDialog onClose={() => setAdding(false)} from={from} />}
      {viewing && (
        <Suspense fallback={null}>
          <AccountDialog instanceId={viewing} onClose={() => setViewing(null)} />
        </Suspense>
      )}
      {addingAccount && (
        <Suspense fallback={null}>
          <AddClaudeAccount
            onClose={() => setAddingAccount(false)}
            onAdded={(id) => {
              setNewThreadAccount(id);
              setAddingAccount(false);
            }}
          />
        </Suspense>
      )}
      <div
        className={cn(
          "flex-1 overflow-y-auto px-2 pb-2.5",
          rail &&
            "px-0 pb-2 [scrollbar-width:none] narrow:flex narrow:items-center narrow:overflow-x-auto narrow:overflow-y-hidden narrow:px-1.5 narrow:py-1",
        )}
      >
        {pinned.length > 0 && !query && (
          <section className={projectGroupClass(rail)} aria-label={t("sidebar.pinned")}>
            {!rail && (
              <div className="flex items-center justify-between gap-0.5 min-h-7">
                <span className="py-0 px-2 font-medium text-[12px] text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap">
                  {t("sidebar.pinned")}
                </span>
              </div>
            )}
            <ul className={threadListClass(rail)}>
              {pinned.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  rail={rail}
                  showProject
                  thread={thread}
                  active={thread.id === params.threadId}
                  now={now}
                />
              ))}
            </ul>
          </section>
        )}
        {query && groups.length === 0 && settled.length === 0 && (
          <p className="text-muted-foreground text-[12px] px-2">{t("sidebar.noMatches")}</p>
        )}
        {loaded && groups.every((g) => g.project.scratch) && !query && !adding && !rail && (
          <p className="text-muted-foreground text-[12px] px-2">{t("sidebar.empty")}</p>
        )}
        {groups.map(({ project, threads: list }) => (
          <ProjectGroup
            key={project.id}
            project={project}
            threads={list}
            from={from}
            serverStartIn={settings?.newThreadStartIn ?? null}
            current={project.id === currentProject}
            // Search shows every match, folded or not.
            collapsed={!query && collapsed.has(project.id)}
            onToggle={() => toggleCollapsed(project.id)}
            rail={rail}
            now={now}
            {...(params.threadId ? { activeThreadId: params.threadId } : {})}
          />
        ))}
      </div>
      <SettledShelf
        threads={settled}
        searching={query !== ""}
        rail={rail}
        now={now}
        {...(params.threadId ? { activeThreadId: params.threadId } : {})}
      />
      {/* Usage and the new-thread account sit in the top bar, beside Arrange and Settings. */}
      {tools &&
        createPortal(
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="text-foreground"
              aria-label={t("limits.label")}
              title={t("limits.label")}
              disabled={!openUsage}
              onClick={() => openUsage?.run()}
            >
              <ChartNoAxesColumn size={16} aria-hidden="true" />
            </Button>
            <Picker
              iconOnly
              label={t("sidebar.newThreadsUse")}
              value={picked ?? fallsTo ?? ""}
              // As in the earlier CodeForge (decision 261): one icon while the defaults decide, so
              // it does not change from thread to thread; a picked account shows its logo and mark.
              buttonIcon={
                pickedAccount ? (
                  <AccountIcon account={pickedAccount} size={16} always />
                ) : (
                  <UsersRound size={16} aria-hidden="true" />
                )
              }
              options={instances
                .filter((i) => i.enabled)
                .map((i) => ({
                  value: i.id,
                  label: i.label,
                  icon: <AccountIcon account={i} size={16} />,
                  ...(i.id === fallsTo
                    ? {
                        hint:
                          i.id === defaultAccountId &&
                          defaultModel &&
                          !(currentProject && projects[currentProject]?.defaultInstanceId)
                            ? t("sidebar.defaultModel", { model: defaultModel.label })
                            : t("sidebar.default"),
                      }
                    : {}),
                  action: {
                    label: t("accounts.view", { account: i.label }),
                    icon: <Eye size={14} aria-hidden="true" />,
                    run: () => setViewing(i.id),
                  },
                }))}
              // Picking the default follows the defaults again; any other account is picked on purpose.
              onChange={(id) => setNewThreadAccount(id === fallsTo ? "same" : id)}
              extra={
                canAddClaude
                  ? {
                      label: t("accounts.addClaude"),
                      icon: <Plus size={16} aria-hidden="true" />,
                      run: () => setAddingAccount(true),
                    }
                  : undefined
              }
            />
          </>,
          tools,
        )}
    </nav>
  );
}

/** Dash lengths of the light round a running row, in hundredths of the way round. */
const TRACE_DASHES = [4, 8, 12, 16, 20, 24, 28, 32];

/** The light that runs round a running thread's row at one speed (decision 348). */
function RunningTrace() {
  return (
    <svg className="thread-trace" aria-hidden="true">
      {TRACE_DASHES.map((dash) => (
        <rect key={dash} pathLength={100} style={{ "--dash": `${dash}px` } as CSSProperties} />
      ))}
    </svg>
  );
}
