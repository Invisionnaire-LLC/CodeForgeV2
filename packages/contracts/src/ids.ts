import { z } from "zod/mini";

export const idPrefixes = {
  project: "prj",
  projectAction: "act",
  schedule: "sch",
  thread: "thr",
  run: "run",
  message: "msg",
  item: "itm",
  ask: "ask",
  checkpoint: "chk",
  instance: "ins",
  session: "ses",
  job: "job",
  terminal: "trm",
  device: "dev",
  attachment: "att",
  command: "cmd",
  module: "mod",
  artifact: "art",
} as const;

export type IdKind = keyof typeof idPrefixes;

const uuidV7Pattern = "[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

function prefixedId<const B extends string>(prefix: string, _brand: B) {
  return z
    .string()
    .check(z.regex(new RegExp(`^${prefix}_${uuidV7Pattern}$`), `expected a ${prefix}_ id`))
    .brand<B>();
}

export const ProjectId = prefixedId(idPrefixes.project, "ProjectId");
export const ProjectActionId = prefixedId(idPrefixes.projectAction, "ProjectActionId");
export const ScheduleId = prefixedId(idPrefixes.schedule, "ScheduleId");
export const ThreadId = prefixedId(idPrefixes.thread, "ThreadId");
export const RunId = prefixedId(idPrefixes.run, "RunId");
export const MessageId = prefixedId(idPrefixes.message, "MessageId");
export const ItemId = prefixedId(idPrefixes.item, "ItemId");
export const AskId = prefixedId(idPrefixes.ask, "AskId");
export const CheckpointId = prefixedId(idPrefixes.checkpoint, "CheckpointId");
export const InstanceId = prefixedId(idPrefixes.instance, "InstanceId");
export const SessionId = prefixedId(idPrefixes.session, "SessionId");
export const JobId = prefixedId(idPrefixes.job, "JobId");
export const TerminalId = prefixedId(idPrefixes.terminal, "TerminalId");
export const DeviceId = prefixedId(idPrefixes.device, "DeviceId");
export const AttachmentId = prefixedId(idPrefixes.attachment, "AttachmentId");
export const CommandId = prefixedId(idPrefixes.command, "CommandId");
export const CustomModuleId = prefixedId(idPrefixes.module, "CustomModuleId");
export const ArtifactId = prefixedId(idPrefixes.artifact, "ArtifactId");

export const idSchemas = {
  project: ProjectId,
  projectAction: ProjectActionId,
  schedule: ScheduleId,
  thread: ThreadId,
  run: RunId,
  message: MessageId,
  item: ItemId,
  ask: AskId,
  checkpoint: CheckpointId,
  instance: InstanceId,
  session: SessionId,
  job: JobId,
  terminal: TerminalId,
  device: DeviceId,
  attachment: AttachmentId,
  command: CommandId,
  module: CustomModuleId,
  artifact: ArtifactId,
} as const satisfies Record<IdKind, z.ZodMiniType>;

export type IdOf<K extends IdKind> = z.infer<(typeof idSchemas)[K]>;

export type ProjectId = IdOf<"project">;
export type ProjectActionId = IdOf<"projectAction">;
export type ScheduleId = IdOf<"schedule">;
export type ThreadId = IdOf<"thread">;
export type RunId = IdOf<"run">;
export type MessageId = IdOf<"message">;
export type ItemId = IdOf<"item">;
export type AskId = IdOf<"ask">;
export type CheckpointId = IdOf<"checkpoint">;
export type InstanceId = IdOf<"instance">;
export type SessionId = IdOf<"session">;
export type JobId = IdOf<"job">;
export type TerminalId = IdOf<"terminal">;
export type DeviceId = IdOf<"device">;
export type AttachmentId = IdOf<"attachment">;
export type CommandId = IdOf<"command">;
export type CustomModuleId = IdOf<"module">;
export type ArtifactId = IdOf<"artifact">;
