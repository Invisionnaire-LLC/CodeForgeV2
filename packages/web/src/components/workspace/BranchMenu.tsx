import { ServiceCallError } from "@codeforge/client-runtime";
import type { GitBranch, GitBranches } from "@codeforge/contracts";
import { Check, ChevronDown, Plus, RefreshCw } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useClient } from "../../client.tsx";
import { useAction } from "../../commands/registry.ts";
import { errorText, t } from "../../i18n/t.ts";
import { useFloating } from "../Picker.tsx";
import type { WorkspaceUi } from "./context.tsx";
import { useCall } from "./useCall.ts";

/** "3d ago", "2mo ago": how old a branch's last commit is, in the reader's language. */
function age(at: number, now: number): string {
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });
  const minutes = Math.min(0, Math.round((at - now) / 60_000));
  if (minutes > -60) return format.format(minutes, "minute");
  if (minutes > -48 * 60) return format.format(Math.round(minutes / 60), "hour");
  if (minutes > -60 * 1440) return format.format(Math.round(minutes / 1440), "day");
  if (minutes > -730 * 1440) return format.format(Math.round(minutes / 43_200), "month");
  return format.format(Math.round(minutes / 525_600), "year");
}

const problem = (e: unknown) =>
  e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e);

/**
 * The branch chip over the Changes module, as a button: it opens the repository's branches
 * (decisions 278–279). A filter and a fetch button head the menu; the last few branches checked
 * out come first, then local and remote ones, newest first, each with its last commit's subject,
 * how far it is from its upstream and whether it is merged. With uncommitted changes, picking a
 * branch commits them first; a new branch takes them along.
 */
export function BranchMenu(props: {
  ui: WorkspaceUi;
  branch: string | null;
  upstream: string | null;
  /** Files changed in the folder: a switch commits them first. */
  changed: number;
  hasRemote: boolean;
  /** Opens the commit box, which switches to `branch` once the commit is made. */
  onCommitFirst(branch: string): void;
}) {
  const { ui } = props;
  const client = useClient();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useCall<GitBranches>(
    "git.branches",
    { threadId: ui.threadId },
    open ? `branches:${ui.gitVersion}` : null,
  );

  useFloating(
    open,
    setOpen,
    button,
    panel,
    (menu) => {
      if (!menu.contains(document.activeElement)) {
        menu.querySelector<HTMLElement>("input, button:not(:disabled)")?.focus();
      }
    },
    `${list.data?.branches.length}:${creating}`,
  );

  const shut = () => {
    setOpen(false);
    setFilter("");
    setCreating(false);
    setNewName("");
    setError(null);
    button.current?.focus();
  };
  const fetch = async () => {
    setFetching(true);
    setError(null);
    try {
      await client.call("git.fetch", { threadId: ui.threadId });
    } catch (e) {
      setError(problem(e));
    } finally {
      setFetching(false);
      ui.bumpGit();
    }
  };
  useAction("git.branches", () => setOpen(true));
  useAction("git.newBranch", () => {
    setOpen(true);
    setCreating(true);
  });
  useAction("git.fetch", () => void fetch(), { enabled: props.hasRemote && !fetching });

  const pick = async (branch: GitBranch) => {
    if (props.changed > 0) {
      shut();
      props.onCommitFirst(branch.name);
      return;
    }
    setBusy(branch.name);
    setError(null);
    try {
      await client.call("git.switchBranch", { threadId: ui.threadId, branch: branch.name });
      shut();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(null);
      ui.bumpGit();
    }
  };
  const create = async (event: FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) return;
    setBusy(name);
    setError(null);
    try {
      await client.call("git.createBranch", { threadId: ui.threadId, name });
      shut();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(null);
      ui.bumpGit();
    }
  };

  const data = list.data;
  const needle = filter.trim().toLowerCase();
  const shown = (data?.branches ?? []).filter((b) => b.name.toLowerCase().includes(needle));
  const recent = needle
    ? []
    : (data?.recent ?? [])
        .map((name) => shown.find((b) => !b.remote && b.name === name))
        .filter((b): b is GitBranch => !!b);
  const local = shown.filter((b) => !b.remote && !recent.includes(b));
  const remote = shown.filter((b) => b.remote);
  const pickable = (b: GitBranch) =>
    !data?.worktree && !b.elsewhere && busy === null && !(b.name === data?.current && !b.remote);

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const items = [
      ...(panel.current?.querySelectorAll<HTMLElement>(
        '[role="menuitemradio"], [role="menuitem"]',
      ) ?? []),
    ].filter((item) => !(item as HTMLButtonElement).disabled);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const inSearch = document.activeElement === search.current;
    const go = (index: number) => {
      e.preventDefault();
      items[(index + items.length) % items.length]?.focus();
    };
    if (e.key === "Escape") {
      e.preventDefault();
      if (creating) setCreating(false);
      else shut();
    } else if (e.key === "Tab") setOpen(false);
    else if (creating) return;
    else if (e.key === "ArrowDown") go(at + 1);
    else if (e.key === "ArrowUp") {
      if (at === 0) {
        e.preventDefault();
        search.current?.focus();
      } else go(at < 0 ? items.length - 1 : at - 1);
    } else if (inSearch && e.key === "Enter") {
      // Enter in the filter takes the first branch it leaves that can be picked.
      e.preventDefault();
      const first = [...recent, ...local, ...remote].find(pickable);
      if (first) void pick(first);
    } else if (
      !inSearch &&
      !e.metaKey &&
      !e.ctrlKey &&
      !e.altKey &&
      (e.key.length === 1 || e.key === "Backspace")
    ) {
      // Typing anywhere in the menu filters it.
      e.preventDefault();
      setFilter((f) => (e.key === "Backspace" ? f.slice(0, -1) : f + e.key));
      search.current?.focus();
    }
  };

  const now = Date.now();
  const row = (branch: GitBranch) => {
    const current = !branch.remote && branch.name === data?.current;
    const ahead = branch.ahead ?? 0;
    const behind = branch.behind ?? 0;
    return (
      <button
        key={`${branch.remote ? "r" : "l"}:${branch.name}`}
        type="button"
        role="menuitemradio"
        aria-checked={current}
        className="menu-item branch-option"
        disabled={!current && !pickable(branch)}
        onClick={() => (current ? shut() : void pick(branch))}
      >
        <span className="branch-option-top">
          <span className="branch-option-name">{branch.name}</span>
          {branch.merged && (
            <span
              className="branch-tag"
              title={t("branches.mergedTitle", { branch: data?.defaultBranch ?? "" })}
            >
              {t("branches.merged")}
            </span>
          )}
          {(ahead > 0 || behind > 0) && (
            <span
              className="branch-track"
              title={[
                ahead > 0 ? t("git.ahead", { count: ahead }) : "",
                behind > 0 ? t("git.behind", { count: behind }) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              {ahead > 0 && t("branches.ahead", { count: ahead })}
              {behind > 0 && t("branches.behind", { count: behind })}
            </span>
          )}
          <span className="small muted branch-option-age">
            {busy === branch.name
              ? t("git.working")
              : branch.elsewhere
                ? t("branches.elsewhere")
                : age(branch.committedAt, now)}
          </span>
          <Check size={14} className="branch-check" aria-hidden="true" />
        </span>
        {branch.subject && <span className="branch-option-subject">{branch.subject}</span>}
      </button>
    );
  };
  const section = (heading: string, branches: GitBranch[]) =>
    branches.length > 0 && (
      <>
        <div className="picker-heading small muted">{heading}</div>
        {branches.map(row)}
      </>
    );
  const note = data?.worktree
    ? t("branches.worktree")
    : props.changed > 0
      ? t("branches.commitFirst", { count: props.changed })
      : null;

  return (
    <>
      <button
        ref={button}
        type="button"
        className="chip chip-button icon-label"
        aria-haspopup="menu"
        aria-expanded={open}
        title={props.upstream ?? t("branches.title")}
        onClick={() => (open ? shut() : setOpen(true))}
      >
        {props.branch ? t("git.branch", { branch: props.branch }) : t("git.detached")}
        <ChevronDown size={12} aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            className="menu picker-menu branch-menu"
            role="menu"
            aria-label={t("branches.title")}
            onKeyDown={onKey}
          >
            {creating ? (
              <form className="branch-create" onSubmit={(e) => void create(e)}>
                <label className="field-label small">
                  {t("branches.newName")}
                  <input
                    className="input"
                    // biome-ignore lint/a11y/noAutofocus: the menu opened to name a branch.
                    autoFocus
                    placeholder={t("branches.newPlaceholder")}
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                </label>
                <p className="small muted">
                  {props.changed > 0
                    ? t("branches.newWithChanges", {
                        branch: data?.current ?? "HEAD",
                        count: props.changed,
                      })
                    : t("branches.newFrom", { branch: data?.current ?? "HEAD" })}
                </p>
                {error && (
                  <p className="field-error small" role="alert">
                    {error}
                  </p>
                )}
                <div className="form-actions">
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    onClick={() => {
                      setCreating(false);
                      setError(null);
                    }}
                  >
                    {t("rollback.cancel")}
                  </button>
                  <button
                    type="submit"
                    className="button button-primary button-small"
                    disabled={!newName.trim() || busy !== null}
                  >
                    {busy ? t("git.working") : t("branches.create")}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div className="branch-head">
                  <input
                    ref={search}
                    className="input branch-filter"
                    type="search"
                    placeholder={t("branches.filter")}
                    aria-label={t("branches.filter")}
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  />
                  {props.hasRemote && (
                    <button
                      type="button"
                      className={`icon-button icon-button-small${fetching ? " is-spinning" : ""}`}
                      aria-label={t("branches.fetch")}
                      title={t("branches.fetch")}
                      disabled={fetching}
                      onClick={() => void fetch()}
                    >
                      <RefreshCw size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {note && <p className="small muted branch-note">{note}</p>}
                {error && (
                  <p className="field-error small branch-note" role="alert">
                    {error}
                  </p>
                )}
                <div className="branch-list">
                  {list.loading && !data && (
                    <p className="small muted branch-note">{t("git.working")}</p>
                  )}
                  {list.error && (
                    <p className="field-error small branch-note">{errorText(list.error.code)}</p>
                  )}
                  {section(t("branches.recent"), recent)}
                  {section(t("branches.local"), local)}
                  {section(t("branches.remote"), remote)}
                  {data && shown.length === 0 && (
                    <p className="small muted branch-note">{t("branches.none")}</p>
                  )}
                </div>
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item branch-new icon-label"
                  disabled={!!data?.worktree}
                  onClick={() => {
                    setCreating(true);
                    setNewName(needle && !shown.length ? filter.trim() : "");
                    setError(null);
                  }}
                >
                  <Plus size={14} aria-hidden="true" />
                  {t("branches.new")}
                </button>
              </>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
