import type { CodeForgeClient } from "@codeforge/client-runtime";
import type { ProjectId, ProjectView, ThreadView } from "@codeforge/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useClient } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import type { ContextMenuItem } from "./ContextMenu.tsx";
import { afterSettle, splitSettled } from "./sidebarThreads.ts";

/**
 * Settles a thread or brings it back (decision 214). Settling the thread on screen moves on to
 * the next thread of its project, so a run of finished threads can be put away one after
 * another; with none left it goes home.
 */
export function useSettleThread(): (thread: ThreadView) => void {
  const client = useClient();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { threadId?: string };
  return (thread) => {
    const settling = thread.settledAt === null;
    if (settling && thread.id === params.threadId) {
      const { open } = splitSettled(
        Object.values(client.shell.getState().threads).filter(
          (other) => other.projectId === thread.projectId,
        ),
      );
      const next = afterSettle(open, thread.id);
      void navigate(
        next ? { to: "/thread/$threadId", params: { threadId: next.id } } : { to: "/" },
      );
    }
    void client.command("thread.setSettled", { threadId: thread.id, settled: settling });
  };
}

/** Asks for a new name and renames the thread. */
export async function renameThread(client: CodeForgeClient, thread: ThreadView): Promise<void> {
  const title = window.prompt(t("thread.renamePrompt"), thread.title)?.trim();
  if (!title || title === thread.title) return;
  const result = await client.command("thread.rename", { threadId: thread.id, title });
  if (result.status === "rejected") window.alert(errorText(result.error.code));
}

/**
 * Turns a thread without a project into a project of its own (decision 314), named after the
 * thread unless another name is typed. Its folder becomes the project's.
 */
export async function promoteThread(client: CodeForgeClient, thread: ThreadView): Promise<void> {
  const name = window.prompt(t("thread.promotePrompt"), thread.title)?.trim();
  if (!name) return;
  const result = await client.command("thread.promote", { threadId: thread.id, name });
  if (result.status === "rejected") window.alert(errorText(result.error.code));
}

/**
 * Moves a thread without a project into a project (decision 315). Its old folder's files are not
 * copied, so the question says so before offering to delete that folder.
 */
async function moveThread(
  client: CodeForgeClient,
  thread: ThreadView,
  projectId: ProjectId,
): Promise<void> {
  const path = thread.worktree?.path;
  const removeFolder = path ? window.confirm(t("thread.moveFolder", { path })) : false;
  const result = await client.command("thread.move", {
    threadId: thread.id,
    projectId,
    removeFolder,
  });
  if (result.status === "rejected") window.alert(errorText(result.error.code));
}

/** The projects a thread without a project can move to, as menu items under one heading. */
export function moveThreadItems(
  client: CodeForgeClient,
  thread: ThreadView,
  projects: Readonly<Record<string, ProjectView>>,
): ContextMenuItem[] {
  return Object.values(projects)
    .filter((project) => !project.scratch)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((project, index) => ({
      id: `move-${project.id}`,
      label: project.name,
      ariaLabel: t("thread.moveToProject", { project: project.name }),
      ...(index === 0 ? { heading: t("thread.moveTo"), separated: true } : {}),
      run: () => void moveThread(client, thread, project.id),
    }));
}

/**
 * Deletes a thread after asking (decision 203): worktree cleanup refuses uncommitted changes
 * unless forced. True when the thread is gone.
 */
export async function deleteThread(client: CodeForgeClient, thread: ThreadView): Promise<boolean> {
  if (!window.confirm(t("thread.deleteConfirm", { title: thread.title }))) return false;
  const path = thread.worktree?.path;
  // A thread without a project has a plain folder there, deleted with what is in it.
  const ask = thread.worktree?.branch ? "thread.deleteWorktree" : "thread.deleteFolder";
  const removeWorktree = path ? window.confirm(t(ask, { path })) : false;
  let result = await client.command("thread.delete", { threadId: thread.id, removeWorktree });
  if (result.status === "rejected" && result.error.code === "dirty_worktree") {
    const files = (result.error.details?.files as string[] | undefined) ?? [];
    if (!window.confirm(t("thread.deleteDirty", { files: files.join("\n") }))) return false;
    result = await client.command("thread.delete", {
      threadId: thread.id,
      removeWorktree,
      force: true,
    });
  }
  if (result.status === "accepted") return true;
  window.alert(errorText(result.error.code));
  return false;
}
