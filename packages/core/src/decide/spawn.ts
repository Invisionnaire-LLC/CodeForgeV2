import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  reject,
} from "../commands.ts";
import type { ReadModel } from "../ports.ts";
import { decideRunSend } from "./run.ts";
import { decideThreadCreate } from "./thread.ts";

/**
 * An agent starts a thread beside its own (`start_thread`, decision 381): made in the same
 * project on the same account and model, in a worktree of its own, never in a higher mode than
 * the thread that started it, and with the prompt sent as its first message. All or nothing,
 * as a scheduled task's new thread is. A thread an agent started cannot start more.
 */
export function decideThreadSpawn(
  payload: Extract<InternalCommand, { type: "thread.spawn" }>["payload"],
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const parent = read.thread(payload.parentThreadId);
  if (!parent || parent.archivedAt !== null) return reject("not_found", "No such thread.");
  if (parent.parentThreadId !== null) {
    return reject(
      "permission_denied",
      "A thread started by another cannot start threads of its own.",
    );
  }
  const title = payload.title.trim().slice(0, 120);
  const prompt = payload.prompt.trim();
  if (!title) return reject("validation_failed", "A thread needs a title.");
  if (!prompt) return reject("validation_failed", "A thread needs a prompt to start with.");

  const created = decideThreadCreate(
    {
      projectId: parent.projectId,
      title,
      instanceId: parent.instanceId,
      modeCeiling: parent.runtimeMode,
    },
    read,
    ctx,
    { parentThreadId: parent.id },
  );
  if (created.kind !== "accept") return created;
  const first = created.events[0];
  if (first?.event.type !== "thread.created") return reject("internal", "Not started.");
  // The parent's model and effort, so the work goes on as it was going.
  const thread = { ...first.event.payload.thread, modelSelection: parent.modelSelection };
  const view: ReadModel = {
    ...read,
    thread: (id) => (id === thread.id ? thread : read.thread(id)),
  };
  const sent = decideRunSend({ threadId: thread.id, text: prompt, attachmentIds: [] }, view, ctx);
  if (sent.kind !== "accept") return sent;
  return accept(
    [
      { ...first, event: { type: "thread.created", payload: { thread } } },
      ...created.events.slice(1),
      ...sent.events,
    ],
    [...created.jobs, ...sent.jobs],
    [...created.createdIds, ...sent.createdIds],
  );
}
