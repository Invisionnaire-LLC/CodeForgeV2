import type { CommandPayload } from "@codeforge/contracts";
import { accept, type DecideContext, type Decision, reject } from "../commands.ts";
import type { ReadModel } from "../ports.ts";

/** A global action, or one for a project; it goes last in its list (03, project action). */
export function decideProjectActionCreate(
  payload: CommandPayload<"projectAction.create">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  if (payload.projectId !== null) {
    const project = read.project(payload.projectId);
    if (!project || project.removedAt !== null) return reject("not_found", "No such project.");
  }
  const list = read.projectActions(payload.projectId);
  const id = ctx.newId("projectAction");
  return accept(
    [
      {
        event: {
          type: "projectAction.created",
          payload: {
            action: {
              id,
              projectId: payload.projectId,
              label: payload.label,
              command: payload.command,
              icon: payload.icon,
              sortOrder: Math.max(0, ...list.map((a) => a.sortOrder)) + 1,
              runOnWorktreeCreate: payload.runOnWorktreeCreate,
              runOnSettle: payload.runOnSettle,
              stopOnSettle: payload.stopOnSettle,
              background: payload.background,
              previewUrl: payload.previewUrl,
              openPreviewOnRun: payload.openPreviewOnRun,
            },
          },
        },
        ...(payload.projectId ? { projectId: payload.projectId } : {}),
      },
    ],
    [],
    [id],
  );
}

export function decideProjectActionUpdate(
  payload: CommandPayload<"projectAction.update">,
  read: ReadModel,
): Decision {
  const action = read.projectAction(payload.actionId);
  if (!action) return reject("not_found", "No such action.");
  const { actionId, ...fields } = payload;
  const patch = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
  if (Object.keys(patch).length === 0) return accept([]);
  return accept([
    {
      event: { type: "projectAction.updated", payload: { actionId, patch } },
      ...(action.projectId ? { projectId: action.projectId } : {}),
    },
  ]);
}

/** A new order for one list; it must name exactly the list's actions (07, reorder). */
export function decideProjectActionReorder(
  payload: CommandPayload<"projectAction.reorder">,
  read: ReadModel,
): Decision {
  const current = read.projectActions(payload.projectId).map((a) => a.id);
  const next = payload.orderedActionIds;
  if (
    next.length !== current.length ||
    new Set(next).size !== next.length ||
    next.some((id) => !current.includes(id))
  ) {
    return reject("stale_order", "The list changed; reload and try again.");
  }
  return accept([
    {
      event: {
        type: "projectAction.reordered",
        payload: { projectId: payload.projectId, orderedActionIds: next },
      },
      ...(payload.projectId ? { projectId: payload.projectId } : {}),
    },
  ]);
}

export function decideProjectActionDelete(
  payload: CommandPayload<"projectAction.delete">,
  read: ReadModel,
): Decision {
  const action = read.projectAction(payload.actionId);
  if (!action) return reject("not_found", "No such action.");
  return accept([
    {
      event: { type: "projectAction.deleted", payload: { actionId: action.id } },
      ...(action.projectId ? { projectId: action.projectId } : {}),
    },
  ]);
}
