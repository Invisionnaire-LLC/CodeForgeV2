import { boardProblem, type CommandPayload } from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type NewEvent,
  type ProjectCreateChecked,
  type ProjectRelocateChecked,
  reject,
} from "../commands.ts";
import type { ReadModel } from "../ports.ts";

export function decideProjectCreate(
  payload: ProjectCreateChecked["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  if (payload.pathCheck === "missing") {
    return reject("path_not_found", "That folder does not exist.");
  }
  if (payload.pathCheck === "not-directory") {
    return reject("path_not_directory", "That path is a file, not a folder.");
  }
  if (read.activeProjectByRootKey(payload.rootKey)) {
    return reject("project_exists", "That folder is already a project.");
  }
  const id = ctx.newId("project");
  return accept(
    [
      {
        event: {
          type: "project.created",
          payload: {
            project: {
              id,
              name: payload.name,
              rootPath: payload.rootPath,
              sortOrder: read.maxProjectSortOrder() + 1,
              defaultInstanceId: null,
              board: null,
              createdAt: ctx.now,
              updatedAt: ctx.now,
            },
          },
        },
        projectId: id,
        meta: { rootKey: payload.rootKey },
      },
    ],
    [],
    [id],
  );
}

/** Removing a project archives its threads and never touches files on disk. */
/** The account new threads in a project use; it must exist when set (05). */
export function decideProjectSetDefaultInstance(
  payload: CommandPayload<"project.setDefaultInstance">,
  read: ReadModel,
): Decision {
  const project = read.project(payload.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  if (payload.instanceId !== null && !read.instance(payload.instanceId)) {
    return reject("not_found", "No such account.");
  }
  if (project.defaultInstanceId === payload.instanceId) return accept([]);
  return accept([
    {
      event: {
        type: "project.defaultInstanceChanged",
        payload: { projectId: project.id, instanceId: payload.instanceId },
      },
      projectId: project.id,
    },
  ]);
}

/** The project's module board, checked against the board rules (decision 182). */
export function decideProjectSetBoard(
  payload: CommandPayload<"project.setBoard">,
  read: ReadModel,
): Decision {
  const project = read.project(payload.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  const problem = boardProblem(payload.board);
  if (problem) return reject("validation_failed", problem);
  if (JSON.stringify(project.board) === JSON.stringify(payload.board)) return accept([]);
  return accept([
    {
      event: {
        type: "project.boardChanged",
        payload: { projectId: project.id, board: payload.board },
      },
      projectId: project.id,
    },
  ]);
}

/**
 * The project's folder moved (S03 "fix path"). Threads at the project root start a new
 * conversation with a summary, because providers key conversations by folder (05 rule 16).
 */
export function decideProjectRelocate(
  payload: ProjectRelocateChecked["payload"],
  read: ReadModel,
): Decision {
  const project = read.project(payload.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  if (payload.pathCheck === "missing")
    return reject("path_not_found", "That folder does not exist.");
  if (payload.pathCheck === "not-directory") {
    return reject("path_not_directory", "That path is a file, not a folder.");
  }
  const other = read.activeProjectByRootKey(payload.rootKey);
  if (other && other.id !== project.id) {
    return reject("project_exists", "That folder is already a project.");
  }
  const threadIds = read.unarchivedThreadIds(project.id);
  if (threadIds.some((id) => read.activeRun(id))) {
    return reject("thread_busy", "Wait for the project's runs to finish.");
  }
  const handoffThreadIds = threadIds.filter((id) => {
    const thread = read.thread(id);
    return thread !== null && (thread.worktree === null || thread.worktree === undefined);
  });
  return accept([
    {
      event: {
        type: "project.relocated",
        payload: { projectId: project.id, rootPath: payload.rootPath, handoffThreadIds },
      },
      projectId: project.id,
      meta: { rootKey: payload.rootKey },
    },
  ]);
}

export function decideProjectRemove(
  payload: CommandPayload<"project.remove">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const project = read.project(payload.projectId);
  if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  const events: NewEvent[] = read.unarchivedThreadIds(project.id).map((threadId) => ({
    event: { type: "thread.archived", payload: { threadId, archivedAt: ctx.now } },
    projectId: project.id,
    threadId,
  }));
  events.push({
    event: { type: "project.removed", payload: { projectId: project.id, removedAt: ctx.now } },
    projectId: project.id,
  });
  return accept(events);
}
