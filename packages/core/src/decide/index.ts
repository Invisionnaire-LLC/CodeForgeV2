import { accept, type DecidableCommand, type DecideContext, type Decision } from "../commands.ts";
import type { ReadModel } from "../ports.ts";
import { decideAskRespond } from "./ask.ts";
import { decideBoardSet } from "./board.ts";
import {
  decideCheckpointRecord,
  decideCheckpointRollback,
  decideRestoreFiles,
  decideRollbackComplete,
  decideThreadNotice,
  decideThreadPage,
  decideWorktreeResult,
} from "./checkpoint.ts";
import {
  decideHandoffDone,
  decideInstanceAdd,
  decideInstanceRemove,
  decideInstanceReport,
  decideInstanceSetConnectors,
  decideInstanceSetEnabled,
  decideInstanceSetLocalMcp,
  decideInstanceUpdate,
  decideThreadSetInstance,
  decideThreadSetModel,
  decideThreadSetRuntimeMode,
} from "./instance.ts";
import {
  decideModuleRemove,
  decideModuleRename,
  decideModuleSave,
  decideModuleSetPower,
} from "./module.ts";
import {
  decideProjectCreate,
  decideProjectRelocate,
  decideProjectRemove,
  decideProjectRename,
  decideProjectSetDefaultInstance,
  decideProjectSetThreadDefaults,
} from "./project.ts";
import {
  decideProjectActionCreate,
  decideProjectActionDelete,
  decideProjectActionReorder,
  decideProjectActionUpdate,
} from "./projectAction.ts";
import {
  decideCancelQueued,
  decideCancelRetryAtReset,
  decidePauseQueue,
  decideResumeQueue,
  decideRunRetry,
  decideRunRetryAtReset,
  decideRunRetryDue,
} from "./queue.ts";
import {
  decideAdapterReport,
  decideAutoTitle,
  decideConversationLost,
  decideJobFailed,
  decideRunAbandon,
  decideRunBegin,
  decideRunInterrupt,
  decideRunLost,
  decideRunNoResponse,
  decideRunResponding,
  decideRunSend,
  decideRunSteer,
  decideRunSteerQueued,
} from "./run.ts";
import {
  decideScheduleCreate,
  decideScheduleDelete,
  decideScheduleDue,
  decideScheduleRunNow,
  decideScheduleSetEnabled,
  decideScheduleUpdate,
} from "./schedule.ts";
import { decideThreadSpawn } from "./spawn.ts";
import { decideThemeInstall, decideThemeUninstall } from "./theme.ts";
import {
  decideThreadArchive,
  decideThreadClearSubagents,
  decideThreadCreate,
  decideThreadDelete,
  decideThreadMarkRead,
  decideThreadMove,
  decideThreadPromote,
  decideThreadRename,
  decideThreadSetPinned,
  decideThreadSetPreview,
  decideThreadSetSettled,
} from "./thread.ts";

/** Pure: no I/O, no clock, no id generation beyond `ctx`. */
export function decide(command: DecidableCommand, read: ReadModel, ctx: DecideContext): Decision {
  switch (command.type) {
    case "theme.install":
      return decideThemeInstall(command.payload, read);
    case "theme.uninstall":
      return decideThemeUninstall(command.payload, read);
    case "schedule.create":
      return decideScheduleCreate(command.payload, read, ctx);
    case "schedule.update":
      return decideScheduleUpdate(command.payload, read, ctx);
    case "schedule.setEnabled":
      return decideScheduleSetEnabled(command.payload, read, ctx);
    case "schedule.delete":
      return decideScheduleDelete(command.payload, read);
    case "schedule.runNow":
      return decideScheduleRunNow(command.payload, read, ctx);
    case "schedule.due":
      return decideScheduleDue(command.payload, read, ctx);
    case "projectAction.create":
      return decideProjectActionCreate(command.payload, read, ctx);
    case "projectAction.update":
      return decideProjectActionUpdate(command.payload, read);
    case "projectAction.reorder":
      return decideProjectActionReorder(command.payload, read);
    case "projectAction.delete":
      return decideProjectActionDelete(command.payload, read);
    case "project.relocate":
      return decideProjectRelocate(command.payload, read);
    case "project.setDefaultInstance":
      return decideProjectSetDefaultInstance(command.payload, read);
    case "project.setThreadDefaults":
      return decideProjectSetThreadDefaults(command.payload, read);
    case "board.set":
      return decideBoardSet(command.payload, read);
    case "module.save":
      return decideModuleSave(command.payload, read);
    case "module.rename":
      return decideModuleRename(command.payload, read, ctx);
    case "module.setPower":
      return decideModuleSetPower(command.payload, read, ctx);
    case "module.remove":
      return decideModuleRemove(command.payload, read);
    case "project.create":
      return decideProjectCreate(command.payload, read, ctx);
    case "project.rename":
      return decideProjectRename(command.payload, read);
    case "project.remove":
      return decideProjectRemove(command.payload, read, ctx);
    case "thread.create":
      return decideThreadCreate(command.payload, read, ctx);
    case "thread.clearSubagents":
      return decideThreadClearSubagents(command.payload, read);
    case "thread.rename":
      return decideThreadRename(command.payload, read);
    case "thread.markRead":
      return decideThreadMarkRead(command.payload, read, ctx);
    case "thread.setPinned":
      return decideThreadSetPinned(command.payload, read);
    case "thread.setSettled":
      return decideThreadSetSettled(command.payload, read, ctx);
    case "thread.setPreview":
      return decideThreadSetPreview(command.payload, read);
    case "thread.setModel":
      return decideThreadSetModel(command.payload, read, ctx);
    case "thread.setRuntimeMode":
      return decideThreadSetRuntimeMode(command.payload, read, ctx);
    case "thread.setInstance":
      return decideThreadSetInstance(command.payload, read);
    case "instance.add":
      return decideInstanceAdd(command.payload, read, ctx);
    case "instance.update":
      return decideInstanceUpdate(command.payload, read);
    case "instance.setEnabled":
      return decideInstanceSetEnabled(command.payload, read);
    case "instance.setConnectors":
      return decideInstanceSetConnectors(command.payload, read);
    case "instance.setLocalMcp":
      return decideInstanceSetLocalMcp(command.payload, read);
    case "instance.remove":
      return decideInstanceRemove(command.payload, read);
    case "instance.seed":
    case "instance.health":
    case "instance.auth":
    case "instance.catalog":
    case "instance.connectors":
    case "instance.localMcp":
    case "instance.limits":
      return decideInstanceReport(command, read);
    case "thread.handoffDone":
      return decideHandoffDone(command.payload, read);
    case "thread.move":
      return decideThreadMove(command.payload, read, ctx);
    case "thread.promote":
      return decideThreadPromote(command.payload, read, ctx);
    case "thread.archive":
      return decideThreadArchive(command.payload, read, ctx);
    case "thread.delete":
      return decideThreadDelete(command.payload, read, ctx);
    case "checkpoint.rollback":
      return decideCheckpointRollback(command.payload, read, ctx);
    case "checkpoint.restoreFiles":
      return decideRestoreFiles(command.payload, read, ctx);
    case "checkpoint.record":
      return decideCheckpointRecord(command.payload, read);
    case "rollback.complete":
      return decideRollbackComplete(command.payload, read, ctx);
    case "worktree.result":
      return decideWorktreeResult(command.payload, read);
    case "thread.notice":
      return decideThreadNotice(command.payload, read, ctx);
    case "thread.page":
      return decideThreadPage(command.payload, read, ctx);
    case "thread.spawn":
      return decideThreadSpawn(command.payload, read, ctx);
    case "run.send":
      return decideRunSend(command.payload, read, ctx);
    case "run.interrupt":
      return decideRunInterrupt(command.payload, read, ctx);
    case "run.steer":
      return decideRunSteer(command.payload, read, ctx);
    case "run.steerQueued":
      return decideRunSteerQueued(command.payload, read, ctx);
    case "run.cancelQueued":
      return decideCancelQueued(command.payload, read);
    case "run.resumeQueue":
      return decideResumeQueue(command.payload, read, ctx);
    case "run.retry":
      return decideRunRetry(command.payload, read, ctx);
    case "run.retryAtReset":
      return decideRunRetryAtReset(command.payload, read, ctx);
    case "run.cancelRetryAtReset":
      return decideCancelRetryAtReset(command.payload, read);
    case "run.retryDue":
      return decideRunRetryDue(command.payload, read, ctx);
    case "thread.autoTitle":
      return decideAutoTitle(command.payload, read);
    case "run.conversationLost":
      return decideConversationLost(command.payload, read, ctx);
    case "run.abandon":
      return decideRunAbandon(command.payload, read, ctx);
    case "run.noResponse":
      return decideRunNoResponse(command.payload, read, ctx);
    case "run.responding":
      return decideRunResponding(command.payload, read);
    case "thread.pauseQueue":
      return decidePauseQueue(command.payload, read);
    case "ask.respond":
      return decideAskRespond(command.payload, read, ctx);
    case "run.begin":
      return decideRunBegin(command.payload, read);
    case "adapter.report":
      return decideAdapterReport(command.payload, read, ctx);
    case "job.succeeded":
      return accept([]);
    case "job.failed":
      return decideJobFailed(command.payload, read, ctx);
    case "run.lost":
      return decideRunLost(command.payload, read, ctx);
  }
}
