import type { InstanceId, ProjectView, ThreadView } from "@codeforge/contracts";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  FolderPlus,
  Plus,
  Search,
  Settings,
  SquarePen,
  Star,
  UsersRound,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCan, useClient, useShell } from "../client.tsx";
import { useAction, useRegistry } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { ProviderIcon } from "../icons/ProviderIcon.tsx";
import { AddProjectDialog } from "./AddProject.tsx";
import { shortAge, useNow } from "./age.ts";
import { Picker, Popover } from "./Picker.tsx";
import { StatusDot } from "./StatusDot.tsx";
import { AccountsUsage } from "./UsageLimits.tsx";

const NEW_THREAD_KEY = "codeforge.newThreadAccount";
const COLLAPSED_KEY = "codeforge.collapsedProjects";

/** The projects this browser has folded away; every project starts open (decision 185). */
function useCollapsedProjects(): [ReadonlySet<string>, (projectId: string) => void] {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]");
      return new Set(Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []);
    } catch {
      return new Set();
    }
  });
  const toggle = (projectId: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(projectId)) next.add(projectId);
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      return next;
    });
  return [collapsed, toggle];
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
 * The logo of the thread's account, so threads on different accounts are told apart at a glance
 * (05, decision 183). Two accounts of one kind add their initials.
 */
function AccountBadge(props: { instanceId: string }) {
  const instances = useShell((s) => s.instances);
  const instance = instances.find((i) => i.id === props.instanceId);
  const enabled = instances.filter((i) => i.enabled);
  if (!instance || enabled.length < 2) return null;
  const twin = enabled.some((i) => i.id !== instance.id && i.kind === instance.kind);
  const initials = instance.label
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className="account-badge"
      title={instance.label}
      style={
        instance.accentColor
          ? { background: `color-mix(in srgb, ${instance.accentColor} 35%, transparent)` }
          : undefined
      }
    >
      <ProviderIcon kind={instance.kind} size={12} />
      {twin && initials}
    </span>
  );
}

/** Something needed the user's eyes since a client last showed the thread (03, unread). */
const isUnread = (thread: ThreadView) =>
  thread.attentionAt !== null && (thread.lastReadAt ?? 0) < thread.attentionAt;

function ThreadRow(props: { thread: ThreadView; active: boolean; now: number }) {
  const client = useClient();
  const unread = isUnread(props.thread) && !props.active;
  return (
    <li className="thread-item">
      <Link
        to="/thread/$threadId"
        params={{ threadId: props.thread.id }}
        className={`thread-row${props.active ? " thread-row-active" : ""}${unread ? " thread-row-unread" : ""}`}
        aria-current={props.active ? "page" : undefined}
      >
        <StatusDot status={props.thread.status} />
        <span className="thread-title">{props.thread.title}</span>
        {unread && <span className="unread-dot" role="img" aria-label={t("sidebar.unread")} />}
        <AccountBadge instanceId={props.thread.instanceId} />
        {props.thread.worktree && (
          <span className="thread-branch small muted" title={props.thread.worktree.path}>
            {props.thread.worktree.branch}
          </span>
        )}
        <span className="thread-age">{shortAge(props.thread.lastActivityAt, props.now)}</span>
      </Link>
      <button
        type="button"
        className="icon-button icon-button-small thread-pin"
        aria-pressed={props.thread.pinned}
        aria-label={props.thread.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
        title={props.thread.pinned ? t("sidebar.unpin") : t("sidebar.pin")}
        onClick={() =>
          void client.command("thread.setPinned", {
            threadId: props.thread.id,
            pinned: !props.thread.pinned,
          })
        }
      >
        <Star size={13} aria-hidden="true" fill={props.thread.pinned ? "currentColor" : "none"} />
      </button>
    </li>
  );
}

function ProjectGroup(props: {
  project: ProjectView;
  threads: ThreadView[];
  activeThreadId?: string;
  /** The account a plain "New thread" uses here, when one applies. */
  preferred: InstanceId | null;
  /** The project of the open thread (or the first one): Mod+N makes a thread here. */
  current: boolean;
  /** Folded away: only the open thread, if it is here, still shows. */
  collapsed: boolean;
  onToggle(): void;
  now: number;
}) {
  const admin = useCan("admin");
  const client = useClient();
  const navigate = useNavigate();
  const { project } = props;

  const instances = useShell((s) => s.instances);
  const [menuOpen, setMenuOpen] = useState(false);
  // The project's menu closes on Escape or a press anywhere else.
  const group = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (e.target instanceof Node && !group.current?.contains(e.target)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);
  const usable = (id: string | null) =>
    instances.find((i) => i.id === id && i.enabled && i.available) ?? null;
  // The project's own default first, then this browser's choice (05).
  const chosen = usable(project.defaultInstanceId) ?? usable(props.preferred);

  async function newThread(instanceId: InstanceId | null, onBranch = false) {
    setMenuOpen(false);
    const branchName = onBranch ? window.prompt(t("sidebar.branchPrompt"))?.trim() : undefined;
    if (onBranch && !branchName) return;
    const result = await client.command("thread.create", {
      projectId: project.id,
      ...(instanceId ? { instanceId } : {}),
      ...(branchName ? { binding: { kind: "new-worktree" as const, branchName } } : {}),
    });
    if (result.status === "rejected") {
      window.alert(errorText(result.error.code));
      return;
    }
    const threadId = result.status === "accepted" ? result.createdIds[0] : undefined;
    if (threadId) await navigate({ to: "/thread/$threadId", params: { threadId } });
  }

  useAction("thread.new", () => void newThread(chosen?.id ?? null), { enabled: props.current });

  async function remove() {
    if (!window.confirm(t("sidebar.removeConfirm", { project: project.name }))) return;
    await client.command("project.remove", { projectId: project.id });
  }

  const shown = props.collapsed
    ? props.threads.filter((thread) => thread.id === props.activeThreadId)
    : props.threads;

  return (
    <section className="project-group" aria-label={project.name} ref={group}>
      <div className="project-header">
        <button
          type="button"
          className="project-name project-toggle"
          title={project.rootPath}
          aria-expanded={!props.collapsed}
          onClick={props.onToggle}
        >
          {props.collapsed ? (
            <ChevronRight size={14} className="icon" aria-hidden="true" />
          ) : (
            <ChevronDown size={14} className="icon" aria-hidden="true" />
          )}
          <span className="project-label">{project.name}</span>
          {props.threads.length > 0 && (
            <span className="project-count">{props.threads.length}</span>
          )}
        </button>
        <span className={`project-actions${menuOpen ? " is-open" : ""}`}>
          {/* Plus makes the thread straight away, on the account new threads use here; the
              other accounts, a new branch and the project's own settings are under More. */}
          <button
            type="button"
            className="icon-button"
            onClick={() => void newThread(chosen?.id ?? null)}
            aria-label={t("sidebar.newThread", { project: project.name })}
            title={t("sidebar.newThread", { project: project.name })}
          >
            <Plus size={15} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t("sidebar.projectMenu", { project: project.name })}
            title={t("sidebar.projectMenu", { project: project.name })}
          >
            <Ellipsis size={15} aria-hidden="true" />
          </button>
        </span>
      </div>
      {menuOpen && (
        <div className="menu" role="menu">
          {instances.map((instance) => (
            <button
              key={instance.id}
              type="button"
              role="menuitem"
              className="menu-item"
              disabled={!instance.available || !instance.enabled}
              onClick={() => void newThread(instance.id)}
              title={instance.detail}
            >
              {instance.available
                ? t("sidebar.newThreadWith", { provider: instance.label })
                : t("sidebar.providerUnavailable", {
                    provider: instance.label,
                    reason: instance.detail ?? "",
                  })}
            </button>
          ))}
          {instances
            .filter((instance) => instance.available && instance.enabled)
            .map((instance) => (
              <button
                key={`${instance.id}-branch`}
                type="button"
                role="menuitem"
                className="menu-item"
                onClick={() => void newThread(instance.id, true)}
              >
                {t("sidebar.newThreadBranch", { provider: instance.label })}
              </button>
            ))}
          {admin && (
            <label className="menu-field small">
              {t("sidebar.projectDefault")}
              <select
                className="input input-small"
                value={project.defaultInstanceId ?? ""}
                onChange={(e) =>
                  void client.command("project.setDefaultInstance", {
                    projectId: project.id,
                    instanceId: (e.target.value || null) as InstanceId | null,
                  })
                }
              >
                <option value="">{t("sidebar.projectDefaultNone")}</option>
                {instances.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {admin && (
            <button
              type="button"
              role="menuitem"
              className="menu-item menu-item-danger"
              onClick={() => {
                setMenuOpen(false);
                void remove();
              }}
            >
              {t("sidebar.removeProject", { project: project.name })}
            </button>
          )}
        </div>
      )}
      {props.collapsed ? null : props.threads.length === 0 ? (
        <p className="muted small project-empty">{t("sidebar.noThreads")}</p>
      ) : null}
      {shown.length > 0 && (
        <ul className="thread-list project-threads">
          {shown.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              active={thread.id === props.activeThreadId}
              now={props.now}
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
  const instances = useShell((s) => s.instances);
  const [newThreadAccount, setNewThreadAccount] = useNewThreadAccount();
  const openInstance = params.threadId
    ? threads[params.threadId as ThreadView["id"]]?.instanceId
    : undefined;
  const preferred = (
    newThreadAccount !== "same" && instances.some((i) => i.id === newThreadAccount)
      ? newThreadAccount
      : (openInstance ?? null)
  ) as InstanceId | null;

  const [query, setQuery] = useState("");
  const now = useNow();
  // The palette's own action, so the button and Mod+N make the same thread (S71).
  const newThread = useRegistry((s) => s.handlers["thread.new"]?.at(-1));
  const [collapsed, toggleCollapsed] = useCollapsedProjects();
  const pinned = useMemo(
    () =>
      Object.values(threads)
        .filter((t) => t.pinned)
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt),
    [threads],
  );
  const groups = useMemo(() => {
    const byProject = new Map<string, ThreadView[]>();
    const needle = query.trim().toLowerCase();
    // Search matches a thread's title or its project's name (10, search threads).
    const matches = (thread: ThreadView) =>
      !needle ||
      thread.title.toLowerCase().includes(needle) ||
      (projects[thread.projectId]?.name.toLowerCase().includes(needle) ?? false);
    for (const thread of Object.values(threads)) {
      if (!matches(thread)) continue;
      const list = byProject.get(thread.projectId) ?? [];
      list.push(thread);
      byProject.set(thread.projectId, list);
    }
    return Object.values(projects)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((project) => ({
        project,
        threads: (byProject.get(project.id) ?? []).sort(
          (a, b) => b.lastActivityAt - a.lastActivityAt,
        ),
      }))
      .filter((g) => !needle || g.threads.length > 0);
  }, [projects, threads, query]);

  // Thread order as the sidebar shows it, for previous/next and Mod+1…9 (14).
  const navigate = useNavigate();
  const ordered = useMemo(() => {
    const seen = new Set<string>();
    return [...(query ? [] : pinned), ...groups.flatMap((g) => g.threads)].filter((thread) => {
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
  useAction("threads.search", () => document.getElementById("thread-search")?.focus());
  useAction("project.add", () => setAdding(true), { enabled: admin });
  const currentProject =
    (params.threadId ? threads[params.threadId as ThreadView["id"]]?.projectId : undefined) ??
    groups[0]?.project.id;

  return (
    <nav
      className={props.docked ? "sidebar sidebar-docked" : "sidebar"}
      aria-label={t("sidebar.projects")}
    >
      <div className="sidebar-header">
        <label className="sidebar-search">
          <Search size={15} aria-hidden="true" />
          <input
            id="thread-search"
            type="search"
            className="sidebar-search-input"
            value={query}
            placeholder={t("sidebar.searchPlaceholder")}
            aria-label={t("sidebar.search")}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQuery("");
            }}
          />
        </label>
        {admin && (
          <button
            type="button"
            className="icon-button"
            aria-label={t("sidebar.addProject")}
            title={t("sidebar.addProject")}
            onClick={() => setAdding(true)}
          >
            <FolderPlus size={16} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label={t("action.newThread")}
          title={t("action.newThread")}
          disabled={!newThread}
          onClick={() => newThread?.run()}
        >
          <SquarePen size={16} aria-hidden="true" />
        </button>
      </div>
      {adding && <AddProjectDialog onClose={() => setAdding(false)} preferred={preferred} />}
      <div className="sidebar-scroll">
        {pinned.length > 0 && !query && (
          <section className="project-group" aria-label={t("sidebar.pinned")}>
            <div className="project-header">
              <span className="project-name">{t("sidebar.pinned")}</span>
            </div>
            <ul className="thread-list">
              {pinned.map((thread) => (
                <ThreadRow
                  key={thread.id}
                  thread={thread}
                  active={thread.id === params.threadId}
                  now={now}
                />
              ))}
            </ul>
          </section>
        )}
        {query && groups.length === 0 && <p className="muted small">{t("sidebar.noMatches")}</p>}
        {loaded && groups.length === 0 && !adding && (
          <p className="muted small">{t("sidebar.empty")}</p>
        )}
        {groups.map(({ project, threads: list }) => (
          <ProjectGroup
            key={project.id}
            project={project}
            threads={list}
            preferred={preferred}
            current={project.id === currentProject}
            // Search shows every match, folded or not.
            collapsed={!query && collapsed.has(project.id)}
            onToggle={() => toggleCollapsed(project.id)}
            now={now}
            {...(params.threadId ? { activeThreadId: params.threadId } : {})}
          />
        ))}
      </div>
      <div className="sidebar-footer">
        {/* In a board tile the app's own Settings stays in the top bar. */}
        {!props.docked && (
          <Link
            to="/settings/general"
            className="icon-button"
            aria-label={t("settings.title")}
            title={t("settings.title")}
          >
            <Settings size={16} aria-hidden="true" />
          </Link>
        )}
        <Popover
          label={t("limits.label")}
          icon={<ChartNoAxesColumn size={16} aria-hidden="true" />}
        >
          <AccountsUsage />
        </Popover>
        <Picker
          iconOnly
          label={t("sidebar.newThreadsUse")}
          value={instances.some((i) => i.id === newThreadAccount) ? newThreadAccount : "same"}
          options={[
            {
              value: "same",
              label: t("sidebar.sameAsOpen"),
              icon: <UsersRound size={16} aria-hidden="true" />,
            },
            ...instances
              .filter((i) => i.enabled)
              .map((i) => ({
                value: i.id,
                label: i.label,
                icon: <ProviderIcon kind={i.kind} size={16} />,
              })),
          ]}
          onChange={setNewThreadAccount}
        />
      </div>
    </nav>
  );
}
