import { type CommandPayload, customKind, MAX_MODULES, withoutKind } from "@codeforge/contracts";
import {
  accept,
  type DecideContext,
  type Decision,
  type InternalCommand,
  type NewEvent,
  reject,
} from "../commands.ts";
import type { ReadModel } from "../ports.ts";

/**
 * A board module an agent saved (decision 319). The same id replaces the saved module and keeps
 * when it was made.
 */
export function decideModuleSave(
  payload: Extract<InternalCommand, { type: "module.save" }>["payload"],
  read: ReadModel,
): Decision {
  const saved = read.customModule(payload.module.id);
  if (!saved && read.customModules().length >= MAX_MODULES) {
    return reject("validation_failed", `At most ${MAX_MODULES} modules can be kept.`);
  }
  const module = saved ? { ...payload.module, createdAt: saved.createdAt } : payload.module;
  return accept([{ event: { type: "module.saved", payload: { module } } }]);
}

export function decideModuleRename(
  payload: CommandPayload<"module.rename">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const saved = read.customModule(payload.moduleId);
  if (!saved) return reject("not_found", "No such module.");
  if (saved.name === payload.name) return accept([]);
  return accept([
    {
      event: {
        type: "module.renamed",
        payload: { moduleId: payload.moduleId, name: payload.name, at: ctx.now },
      },
    },
  ]);
}

/** Deletes the module and takes it off the board, so the board never names a missing module. */
export function decideModuleRemove(
  payload: CommandPayload<"module.remove">,
  read: ReadModel,
): Decision {
  if (!read.customModule(payload.moduleId)) return reject("not_found", "No such module.");
  const events: NewEvent[] = [
    { event: { type: "module.removed", payload: { moduleId: payload.moduleId } } },
  ];
  const board = read.board();
  if (board) {
    const left = withoutKind(board, customKind(payload.moduleId));
    if (JSON.stringify(left) !== JSON.stringify(board)) {
      events.push({ event: { type: "board.changed", payload: { board: left } } });
    }
  }
  return accept(events);
}
