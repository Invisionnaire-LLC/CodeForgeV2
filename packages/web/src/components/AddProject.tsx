import { ServiceCallError } from "@codeforge/client-runtime";
import type { FolderBrowse, InstanceId, ProjectId } from "@codeforge/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { desktop, useClient, useShell } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { Dialog } from "./Dialog.tsx";

/** A browse error in words: some codes mean something narrower here than elsewhere. */
function browseError(e: unknown): string {
  const code = e instanceof ServiceCallError ? e.code : "internal";
  if (code === "permission_denied") return t("addProject.noAccess");
  if (code === "validation_failed") return t("addProject.fullPath");
  return errorText(code);
}

/**
 * Add a project by picking its folder (S03): browse the folders of the machine the server runs on
 * (or, in the desktop app, use the system picker), then open a new thread in it, ready to chat.
 */
export function AddProjectDialog(props: { onClose(): void; preferred?: InstanceId | null }) {
  const client = useClient();
  const navigate = useNavigate();
  const projects = useShell((s) => s.projects);
  const instances = useShell((s) => s.instances);
  const [listing, setListing] = useState<FolderBrowse | null>(null);
  const [typed, setTyped] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const browse = useCallback(
    async (path: string | undefined, hidden: boolean) => {
      setError(null);
      try {
        const next = (await client.call("folders.browse", {
          ...(path ? { path } : {}),
          showHidden: hidden,
        })) as FolderBrowse;
        setListing(next);
        setTyped(next.path);
      } catch (e) {
        setError(browseError(e));
      }
    },
    [client],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the home folder, once, on open
  useEffect(() => {
    void browse(undefined, false);
  }, []);

  /** Add the folder as a project (or reuse the project it already is) and open a new thread. */
  async function add(rootPath: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const created = await client.command("project.create", { rootPath });
    let projectId: ProjectId | undefined;
    if (created.status === "accepted") {
      projectId = created.createdIds[0] as ProjectId | undefined;
    } else if (created.status === "rejected" && created.error.code === "project_exists") {
      projectId = Object.values(projects).find((p) => p.rootPath === rootPath)?.id;
    }
    if (!projectId) {
      setBusy(false);
      setError(errorText(created.status === "rejected" ? created.error.code : "internal"));
      return;
    }
    const project = projects[projectId];
    const usable = (id: string | null | undefined) =>
      instances.find((i) => i.id === id && i.enabled && i.available)?.id;
    const instanceId = usable(project?.defaultInstanceId) ?? usable(props.preferred);
    const thread = await client.command("thread.create", {
      projectId,
      ...(instanceId ? { instanceId } : {}),
    });
    setBusy(false);
    props.onClose();
    const threadId = thread.status === "accepted" ? thread.createdIds[0] : undefined;
    if (threadId) {
      await navigate({ to: "/thread/$threadId", params: { threadId } });
    } else if (thread.status === "rejected") {
      // The project is added either way; the thread can be started from the sidebar.
      window.alert(errorText(thread.error.code));
    }
  }

  async function pickWithSystem() {
    const picked = await desktop?.pickFolder?.();
    if (picked) await add(picked);
  }

  function go(event: FormEvent) {
    event.preventDefault();
    if (typed.trim()) void browse(typed.trim(), showHidden);
  }

  const here = listing?.path ?? "";
  const name = here.split(/[\\/]/).filter(Boolean).pop() ?? here;
  const alreadyProject = Object.values(projects).some((p) => p.rootPath === here);

  return (
    <Dialog title={t("addProject.title")} onClose={props.onClose} wide>
      <p className="small muted">{t("addProject.intro")}</p>
      <form className="folder-path" onSubmit={go}>
        <label className="visually-hidden" htmlFor="add-project-path">
          {t("addProject.label")}
        </label>
        <input
          id="add-project-path"
          className="input"
          value={typed}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" className="button button-small">
          {t("addProject.go")}
        </button>
      </form>
      <div className="folder-nav">
        <button
          type="button"
          className="button button-small"
          disabled={!listing?.parent}
          onClick={() => listing?.parent && void browse(listing.parent, showHidden)}
        >
          {t("addProject.up")}
        </button>
        <button
          type="button"
          className="button button-small"
          disabled={!listing}
          onClick={() => listing && void browse(listing.home, showHidden)}
        >
          {t("addProject.home")}
        </button>
        {listing && listing.roots.length > 1 && (
          <select
            className="input input-small folder-drive"
            aria-label={t("addProject.drive")}
            value={listing.roots.find((r) => here.toLowerCase().startsWith(r.toLowerCase())) ?? ""}
            onChange={(e) => void browse(e.target.value, showHidden)}
          >
            {listing.roots.map((root) => (
              <option key={root} value={root}>
                {root}
              </option>
            ))}
          </select>
        )}
        <label className="folder-hidden small">
          <input
            type="checkbox"
            checked={showHidden}
            onChange={(e) => {
              setShowHidden(e.target.checked);
              if (listing) void browse(listing.path, e.target.checked);
            }}
          />{" "}
          {t("addProject.showHidden")}
        </label>
        {listing?.git && <span className="chip">{t("addProject.git")}</span>}
      </div>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
      <ul className="folder-list" aria-label={t("addProject.folders")}>
        {listing?.folders.map((folder) => (
          <li key={folder.path}>
            <button
              type="button"
              className="folder-item"
              onClick={() => void browse(folder.path, showHidden)}
            >
              {folder.name}
            </button>
          </li>
        ))}
        {listing && listing.folders.length === 0 && (
          <li className="small muted folder-empty">{t("addProject.empty")}</li>
        )}
      </ul>
      {listing?.truncated && (
        <p className="small muted">
          {t("addProject.truncated", { count: listing.folders.length })}
        </p>
      )}
      <div className="form-actions folder-actions">
        {desktop?.pickFolder && (
          <button
            type="button"
            className="button button-quiet folder-system"
            disabled={busy}
            onClick={() => void pickWithSystem()}
          >
            {t("addProject.system")}
          </button>
        )}
        <button type="button" className="button button-quiet" onClick={props.onClose}>
          {t("addProject.cancel")}
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !listing}
          onClick={() => void add(here)}
        >
          {alreadyProject
            ? t("addProject.openExisting", { name })
            : t("addProject.addFolder", { name })}
        </button>
      </div>
    </Dialog>
  );
}
