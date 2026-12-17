import { type CodeForgeClient, ServiceCallError } from "@codeforge/client-runtime";
import type {
  CommandResult,
  ProjectId,
  ProjectView,
  ThreadId,
  ThreadView,
} from "@codeforge/contracts";
import { useNavigate, useParams } from "@tanstack/react-router";
import { create } from "zustand";
import { useClient } from "../client.tsx";
import { errorText, t } from "../i18n/t.ts";
import { askText } from "./askText.ts";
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

/** Says why the server refused a command, if it did. */
function alertRejected(result: CommandResult): void {
  if (result.status === "rejected") window.alert(errorText(result.error.code));
}

/** Asks for a new name and renames the thread. */
export async function renameThread(client: CodeForgeClient, thread: ThreadView): Promise<void> {
  const title = await askText({
    title: t("action.rename"),
    label: t("thread.renamePrompt"),
    value: thread.title,
  });
  if (!title || title === thread.title) return;
  const result = await client.command("thread.rename", { threadId: thread.id, title });
  alertRejected(result);
}

/** The threads whose new title is being written, so their rows can show it. */
export const useRetitling = create<{ ids: ReadonlySet<string> }>(() => ({ ids: new Set() }));

/** Has the thread's agent name it again from what was said in it (decision 349). */
export async function regenerateTitle(client: CodeForgeClient, threadId: ThreadId): Promise<void> {
  if (useRetitling.getState().ids.has(threadId)) return;
  useRetitling.setState(({ ids }) => ({ ids: new Set(ids).add(threadId) }));
  try {
    await client.call("thread.regenerateTitle", { threadId });
  } catch (e) {
    window.alert(e instanceof ServiceCallError ? `${errorText(e.code)} ${e.message}` : String(e));
  } finally {
    useRetitling.setState(({ ids }) => ({
      ids: new Set([...ids].filter((id) => id !== threadId)),
    }));
  }
}

/** Asks for a new name and renames the project; its folder keeps its own (decision 349). */
export async function renameProject(client: CodeForgeClient, project: ProjectView): Promise<void> {
  const name = await askText({
    title: t("action.renameProject"),
    label: t("project.renamePrompt"),
    value: project.name,
  });
  if (!name || name === project.name) return;
  const result = await client.command("project.rename", { projectId: project.id, name });
  alertRejected(result);
}

/**
 * Turns a thread without a project into a project of its own (decision 314), named after the
 * thread unless another name is typed. Its folder becomes the project's.
 */
export async function promoteThread(client: CodeForgeClient, thread: ThreadView): Promise<void> {
  const name = await askText({
    title: t("thread.promote"),
    label: t("thread.promotePrompt"),
    value: thread.title,
  });
  if (!name) return;
  const result = await client.command("thread.promote", { threadId: thread.id, name });
  alertRejected(result);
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
  alertRejected(result);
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
/**
 * Clears every settled thread off the shelf (decision 364): archived, their history kept and no
 * file touched. One at work is left where it is. Resolves to the ids cleared.
 */
export async function clearSettled(
  client: CodeForgeClient,
  threads: readonly ThreadView[],
): Promise<Set<string>> {
  const gone = new Set<string>();
  if (threads.length === 0) return gone;
  if (!window.confirm(t("sidebar.clearSettledConfirm", { count: threads.length }))) return gone;
  let failed = 0;
  let lastError = "";
  for (const thread of threads) {
    const result = await client.command("thread.archive", { threadId: thread.id });
    if (result.status === "accepted") gone.add(thread.id);
    else {
      failed += 1;
      lastError = errorText(result.error.code);
    }
  }
  if (failed > 0) {
    window.alert(t("sidebar.clearSettledFailed", { count: failed, error: lastError }));
  }
  return gone;
}

/**
 * Deletes every settled thread at once (decision 363). One question for all of them, and one
 * for their worktrees and folders; a worktree with uncommitted changes is kept, its thread
 * still goes. Resolves to the ids deleted.
 */
export async function deleteSettled(
  client: CodeForgeClient,
  threads: readonly ThreadView[],
): Promise<Set<string>> {
  const gone = new Set<string>();
  if (threads.length === 0) return gone;
  if (!window.confirm(t("sidebar.deleteSettledConfirm", { count: threads.length }))) return gone;
  const withFolder = threads.some((thread) => thread.worktree?.path);
  const removeWorktree = withFolder && window.confirm(t("sidebar.deleteSettledFolders"));
  let failed = 0;
  let lastError = "";
  for (const thread of threads) {
    const remove = removeWorktree && Boolean(thread.worktree?.path);
    let result = await client.command("thread.delete", {
      threadId: thread.id,
      removeWorktree: remove,
    });
    if (result.status === "rejected" && result.error.code === "dirty_worktree") {
      result = await client.command("thread.delete", {
        threadId: thread.id,
        removeWorktree: false,
      });
    }
    if (result.status === "accepted") gone.add(thread.id);
    else {
      failed += 1;
      lastError = errorText(result.error.code);
    }
  }
  if (failed > 0)
    window.alert(t("sidebar.deleteSettledFailed", { count: failed, error: lastError }));
  return gone;
}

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
