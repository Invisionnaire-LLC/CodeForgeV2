import { z } from "zod";
import { EpochMs } from "./domain.ts";
import { WireError } from "./errors.ts";
import { CommandId, ProjectId, RunId, ThreadId } from "./ids.ts";

/** Global per environment and gap-free. */
export const Sequence = z.number().int().nonnegative();
export type Sequence = z.infer<typeof Sequence>;

/** Command types are validated per command in the command catalog; this is the outer shape. */
export const CommandEnvelope = z.object({
  commandId: CommandId,
  type: z.string().min(1),
  payload: z.unknown(),
  /** Client clock, informational only. */
  issuedAt: EpochMs,
});
export type CommandEnvelope = z.infer<typeof CommandEnvelope>;

export const CommandAccepted = z.object({
  status: z.literal("accepted"),
  commandId: CommandId,
  /** Sequence of the last event the command produced; absent when it produced none. */
  lastSequence: Sequence.optional(),
  createdIds: z.array(z.string()),
});

export const CommandRejected = z.object({
  status: z.literal("rejected"),
  commandId: CommandId,
  error: WireError,
});

export const CommandResult = z.discriminatedUnion("status", [CommandAccepted, CommandRejected]);
export type CommandResult = z.infer<typeof CommandResult>;

export const EventEnvelope = z.object({
  sequence: Sequence,
  type: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  occurredAt: EpochMs,
  commandId: CommandId.optional(),
  projectId: ProjectId.optional(),
  threadId: ThreadId.optional(),
  runId: RunId.optional(),
  payload: z.unknown(),
});
export type EventEnvelope = z.infer<typeof EventEnvelope>;

export const ServiceCall = z.object({
  correlationId: z.string().min(1),
  method: z.string().min(1),
  params: z.unknown(),
});
export type ServiceCall = z.infer<typeof ServiceCall>;

export const ServiceReply = z.union([
  z.object({ correlationId: z.string().min(1), result: z.unknown() }),
  z.object({ correlationId: z.string().min(1), error: WireError }),
]);
export type ServiceReply = z.infer<typeof ServiceReply>;
