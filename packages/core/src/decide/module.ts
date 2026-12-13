import {
  type CommandPayload,
  customKind,
  MAX_MODULES,
  offAfterSave,
  withoutKind,
} from "@codeforge/contracts";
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
  // What the user switched off stays off, and powers that act start off until the user turns
  // them on, whatever the agent asks for (decision 323).
  const off = offAfterSave(saved, {
    powers: payload.module.powers ?? [],
    page: payload.module.page,
  });
  const module = saved
    ? { ...payload.module, createdAt: saved.createdAt, off }
    : { ...payload.module, off };
  return accept([{ event: { type: "module.saved", payload: { module } } }]);
}

/** Switches one of a module's powers off or back on; the record is saved again as it now is. */
export function decideModuleSetPower(
  payload: CommandPayload<"module.setPower">,
  read: ReadModel,
  ctx: DecideContext,
): Decision {
  const saved = read.customModule(payload.moduleId);
  if (!saved) return reject("not_found", "No such module.");
  const off = payload.on
    ? saved.off.filter((p) => p !== payload.power)
    : [...new Set([...saved.off, payload.power])];
  if (off.length === saved.off.length && off.every((p) => saved.off.includes(p))) return accept([]);
  return accept([
    { event: { type: "module.saved", payload: { module: { ...saved, off, updatedAt: ctx.now } } } },
  ]);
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
