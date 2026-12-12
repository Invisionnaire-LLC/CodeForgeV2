import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { CommandPayload } from "@codeforge/contracts";
import type {
  ProjectCreateChecked,
  ProjectRelocateChecked,
  ReadModel,
  ThreadPromoteChecked,
} from "@codeforge/core";

/**
 * Deciders do no I/O, so the server resolves and checks a new project's folder first. The path is
 * canonicalized once (symlinks resolved) and compared case-insensitively on Windows.
 */
/** project.relocate: the new folder, checked and made canonical like a new project's. */
export async function checkProjectRelocate(
  payload: CommandPayload<"project.relocate">,
  platform: NodeJS.Platform,
): Promise<ProjectRelocateChecked> {
  const checked = await checkProjectCreate({ rootPath: payload.rootPath }, platform);
  const { rootPath, rootKey, pathCheck } = checked.payload;
  return {
    type: "project.relocate",
    payload: { projectId: payload.projectId, rootPath, rootKey, pathCheck },
  };
}

export async function checkProjectCreate(
  payload: CommandPayload<"project.create">,
  platform: NodeJS.Platform,
): Promise<ProjectCreateChecked> {
  const p = platform === "win32" ? path.win32 : path.posix;
  const requested = payload.rootPath.trim();
  const base = {
    rootPath: requested,
    rootKey: requested,
    name: payload.name ?? (p.basename(requested) || requested),
  };
  if (!p.isAbsolute(requested)) {
    return { type: "project.create", payload: { ...base, pathCheck: "missing" } };
  }
  let canonical: string;
  try {
    canonical = await realpath(p.resolve(requested));
  } catch {
    return { type: "project.create", payload: { ...base, pathCheck: "missing" } };
  }
  const isDirectory = (await stat(canonical)).isDirectory();
  return {
    type: "project.create",
    payload: {
      rootPath: canonical,
      rootKey: platform === "win32" ? canonical.toLowerCase() : canonical,
      name: payload.name ?? (p.basename(canonical) || canonical),
      pathCheck: isDirectory ? "ok" : "not-directory",
    },
  };
}

/** thread.promote: the thread's folder, checked and made canonical like a new project's. */
export async function checkThreadPromote(
  payload: CommandPayload<"thread.promote">,
  read: Pick<ReadModel, "thread">,
  platform: NodeJS.Platform,
): Promise<ThreadPromoteChecked> {
  const thread = read.thread(payload.threadId);
  const checked = await checkProjectCreate(
    { rootPath: thread?.worktree?.path ?? "", name: payload.name ?? thread?.title ?? "" },
    platform,
  );
  return { type: "thread.promote", payload: { threadId: payload.threadId, ...checked.payload } };
}
