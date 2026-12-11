import { ServiceCallError } from "@codeforge/client-runtime";
import type { FolderBrowse, InstanceId, ProjectId } from "@codeforge/contracts";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Badge } from "~/components/ui/badge.tsx";
import { Button } from "~/components/ui/button.tsx";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { FieldActions, FieldError } from "~/components/ui/field.tsx";
import { Input, NativeSelect } from "~/components/ui/input.tsx";
import { desktop, useClient, useShell } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";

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
/** Whose account a new thread takes: one picked on purpose, or a hint (decision 246). */
export type NewThreadFrom = { instanceId?: InstanceId; openInstanceId?: InstanceId };

export function AddProjectDialog(props: { onClose(): void; from?: NewThreadFrom }) {
  const client = useClient();
  const navigate = useNavigate();
  const projects = useShell((s) => s.projects);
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
    // The server picks the account: defaults, then the hint (decision 246).
    const thread = await client.command("thread.create", { projectId, ...props.from });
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
    <Dialog onClose={props.onClose} size="wide">
      <DialogTitle>{t("addProject.title")}</DialogTitle>
      <p className="text-[12px] text-muted-foreground">{t("addProject.intro")}</p>
      <form className="flex gap-2 mt-2.5 mr-0 mb-2 ml-0" onSubmit={go}>
        <label className="sr-only" htmlFor="add-project-path">
          {t("addProject.label")}
        </label>
        <Input
          id="add-project-path"
          className="flex-1 font-mono"
          value={typed}
          spellCheck={false}
          onChange={(e) => setTyped(e.target.value)}
        />
        <Button type="submit" size="sm">
          {t("addProject.go")}
        </Button>
      </form>
      <div className="flex items-center gap-2 mb-2">
        <Button
          type="button"
          size="sm"
          disabled={!listing?.parent}
          onClick={() => listing?.parent && void browse(listing.parent, showHidden)}
        >
          {t("addProject.up")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!listing}
          onClick={() => listing && void browse(listing.home, showHidden)}
        >
          {t("addProject.home")}
        </Button>
        {listing && listing.roots.length > 1 && (
          <NativeSelect
            size="sm"
            className="folder-drive"
            aria-label={t("addProject.drive")}
            value={listing.roots.find((r) => here.toLowerCase().startsWith(r.toLowerCase())) ?? ""}
            onChange={(e) => void browse(e.target.value, showHidden)}
          >
            {listing.roots.map((root) => (
              <option key={root} value={root}>
                {root}
              </option>
            ))}
          </NativeSelect>
        )}
        <label className="text-[12px] ml-auto">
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
        {listing?.git && <Badge>{t("addProject.git")}</Badge>}
      </div>
      {error && <FieldError role="alert">{error}</FieldError>}
      <ul
        className="list-none mt-0 mr-0 mb-2.5 ml-0 p-1 h-[min(46vh,380px)] overflow-y-auto border border-border rounded-sm"
        aria-label={t("addProject.folders")}
      >
        {listing?.folders.map((folder) => (
          <li key={folder.path}>
            <button
              type="button"
              className="block w-full cursor-pointer rounded-sm border-0 bg-transparent px-2 py-[5px] text-left text-inherit before:mr-2 before:inline-block before:h-[11px] before:w-3.5 before:rounded-[2px] before:bg-primary before:align-[-1px] before:opacity-70 hover:bg-accent focus-visible:bg-accent"
              onClick={() => void browse(folder.path, showHidden)}
            >
              {folder.name}
            </button>
          </li>
        ))}
        {listing && listing.folders.length === 0 && (
          <li className="text-[12px] text-muted-foreground p-2">{t("addProject.empty")}</li>
        )}
      </ul>
      {listing?.truncated && (
        <p className="text-[12px] text-muted-foreground">
          {t("addProject.truncated", { count: listing.folders.length })}
        </p>
      )}
      <FieldActions className="folder-actions">
        {desktop?.pickFolder && (
          <Button
            type="button"
            variant="quiet"
            className="mr-auto"
            disabled={busy}
            onClick={() => void pickWithSystem()}
          >
            {t("addProject.system")}
          </Button>
        )}
        <Button type="button" variant="quiet" onClick={props.onClose}>
          {t("addProject.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          disabled={busy || !listing}
          onClick={() => void add(here)}
        >
          {alreadyProject
            ? t("addProject.openExisting", { name })
            : t("addProject.addFolder", { name })}
        </Button>
      </FieldActions>
    </Dialog>
  );
}
