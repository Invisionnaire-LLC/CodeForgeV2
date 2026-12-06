import type { InstanceId, ProjectView, ThreadView } from "@codeforge/contracts";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { type FormEvent, useEffect, useMemo, useState } from "react";
import { useCan, useClient, useShell } from "../client.tsx";
import { useAction } from "../commands/registry.ts";
import { errorText, t } from "../i18n/t.ts";
import { StatusDot } from "./StatusDot.tsx";

const NEW_THREAD_KEY = "codeforge.newThreadAccount";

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

export function AddProjectForm(props: { onDone(): void }) {
  const client = useClient();
  // A path in the server's own style: the folder lives on the machine the server runs on.
  const platform = useShell((s) => s.server?.platform);
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!path.trim() || busy) return;
    setBusy(true);
    setError(null);
    const result = await client.command("project.create", { rootPath: path.trim() });
    setBusy(false);
    if (result.status === "rejected") {
      setError(errorText(result.error.code));
      return;
    }
    props.onDone();
  }

  return (
    <form className="add-project" onSubmit={submit}>
      <label className="field-label" htmlFor="add-project-path">
        {t("addProject.label")}
      </label>
      <input
        id="add-project-path"
        className="input"
        value={path}
        placeholder={t(
          platform === "win32"
            ? "addProject.placeholderWindows"
            : platform === "darwin"
              ? "addProject.placeholderMac"
              : "addProject.placeholder",
        )}
        onChange={(e) => setPath(e.target.value)}
        aria-describedby="add-project-hint"
        aria-invalid={error !== null}
        // biome-ignore lint/a11y/noAutofocus: the form opens on an explicit click
        autoFocus
      />
      <p
        id="add-project-hint"
        className={error ? "field-error" : "field-hint"}
        role={error ? "alert" : undefined}
      >
        {error ?? t("addProject.hint")}
      </p>
      <div className="form-actions">
        <button type="button" className="button button-quiet" onClick={props.onDone}>
          {t("addProject.cancel")}
        </button>
        <button type="submit" className="button button-primary" disabled={busy || !path.trim()}>
          {t("addProject.submit")}
        </button>
      </div>
    </form>
  );
}

/** A short badge so threads on different accounts are told apart at a glance (05). */
function AccountBadge(props: { instanceId: string }) {
  const instance = useShell((s) => s.instances.find((i) => i.id === props.instanceId));
  const many = useShell((s) => s.instances.filter((i) => i.enabled).length > 1);
  if (!instance || !many) return null;
  const initials = instance.label
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <span
      className={`account-badge account-kind-${instance.kind}`}
      title={instance.label}
      style={
        instance.accentColor
          ? { background: `color-mix(in srgb, ${instance.accentColor} 35%, transparent)` }
          : undefined
      }
    >
      {initials}
    </span>
  );
}

/** Something needed the user's eyes since a client last showed the thread (03, unread). */
const isUnread = (thread: ThreadView) =>
  thread.attentionAt !== null && (thread.lastReadAt ?? 0) < thread.attentionAt;

function ThreadRow(props: { thread: ThreadView; active: boolean }) {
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
        {props.thread.pinned ? "★" : "☆"}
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
}) {
  const admin = useCan("admin");
  const client = useClient();
  const navigate = useNavigate();
  const { project } = props;

  const instances = useShell((s) => s.instances);
  const [menuOpen, setMenuOpen] = useState(false);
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

  return (
    <section className="project-group" aria-label={project.name}>
      <div className="project-header">
        <span className="project-name" title={project.rootPath}>
          {project.name}
        </span>
        <span className={`project-actions${menuOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className="icon-button"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label={t("sidebar.newThread", { project: project.name })}
            title={t("sidebar.newThread", { project: project.name })}
          >
            +
          </button>
          {admin && (
            <button
              type="button"
              className="icon-button"
              onClick={remove}
              aria-label={t("sidebar.removeProject", { project: project.name })}
              title={t("sidebar.removeProject", { project: project.name })}
            >
              ×
            </button>
          )}
        </span>
      </div>
      {menuOpen && (
        <div className="menu" role="menu">
          <button
            type="button"
            role="menuitem"
            className="menu-item menu-item-primary"
            onClick={() => void newThread(chosen?.id ?? null)}
          >
            {chosen
              ? t("sidebar.newThreadWith", { provider: chosen.label })
              : t("sidebar.newThreadDefault")}
          </button>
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
        </div>
      )}
      {props.threads.length === 0 ? (
        <p className="muted small project-empty">{t("sidebar.noThreads")}</p>
      ) : (
        <ul className="thread-list">
          {props.threads.map((thread) => (
            <ThreadRow
              key={thread.id}
              thread={thread}
              active={thread.id === props.activeThreadId}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function Sidebar() {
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
    <nav className="card sidebar" aria-label={t("sidebar.projects")}>
      <div className="sidebar-header">
        <h2 className="sidebar-title">{t("sidebar.projects")}</h2>
        {!adding && admin && (
          <button type="button" className="button button-small" onClick={() => setAdding(true)}>
            {t("sidebar.addProject")}
          </button>
        )}
      </div>
      {adding && <AddProjectForm onDone={() => setAdding(false)} />}
      <div className="sidebar-search">
        <input
          id="thread-search"
          type="search"
          className="input input-small"
          value={query}
          placeholder={t("sidebar.searchPlaceholder")}
          aria-label={t("sidebar.search")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
        />
      </div>
      <div className="sidebar-scroll">
        {pinned.length > 0 && !query && (
          <section className="project-group" aria-label={t("sidebar.pinned")}>
            <div className="project-header">
              <span className="project-name">{t("sidebar.pinned")}</span>
            </div>
            <ul className="thread-list">
              {pinned.map((thread) => (
                <ThreadRow key={thread.id} thread={thread} active={thread.id === params.threadId} />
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
            {...(params.threadId ? { activeThreadId: params.threadId } : {})}
          />
        ))}
      </div>
      <div className="sidebar-footer">
        <label className="small muted sidebar-default">
          {t("sidebar.newThreadsUse")}
          <select
            className="input input-small"
            value={instances.some((i) => i.id === newThreadAccount) ? newThreadAccount : "same"}
            onChange={(e) => setNewThreadAccount(e.target.value)}
          >
            <option value="same">{t("sidebar.sameAsOpen")}</option>
            {instances
              .filter((i) => i.enabled)
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.label}
                </option>
              ))}
          </select>
        </label>
      </div>
    </nav>
  );
}
