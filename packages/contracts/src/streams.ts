import { z } from "zod/mini";
import { Board } from "./board.ts";
import { EpochMs } from "./domain.ts";
import {
  AskView,
  CheckpointView,
  InstanceView,
  ItemView,
  MessageView,
  ProjectActionView,
  ProjectView,
  RunView,
  ScheduleView,
  ThemeView,
  ThreadView,
} from "./entities.ts";
import {
  CommandEnvelope,
  CommandResult,
  EventEnvelope,
  Sequence,
  ServiceCall,
  ServiceReply,
} from "./envelopes.ts";
import { WireError } from "./errors.ts";
import { ItemId, TerminalId, ThreadId } from "./ids.ts";
import { CustomModuleView } from "./modules.ts";
import { Handshake } from "./protocol.ts";

export const ServerInfo = z.object({
  appVersion: z.string(),
  protocolVersion: z.int().check(z.positive()),
  platform: z.string(),
  buildKind: z.enum(["dev", "installed"]),
});
export type ServerInfo = z.infer<typeof ServerInfo>;

export const ShellSnapshot = z.object({
  server: ServerInfo,
  projects: z.array(ProjectView),
  threads: z.array(ThreadView),
  instances: z.array(InstanceView),
  actions: z._default(z.array(ProjectActionView), []),
  themes: z._default(z.array(ThemeView), []),
  schedules: z._default(z.array(ScheduleView), []),
  /** The module board every thread shows; null is the default board (decision 190). */
  board: z._default(z.nullable(Board), null),
  /** Custom modules made with an agent, by name (decision 319). */
  modules: z._default(z.array(CustomModuleView), []),
});
export type ShellSnapshot = z.infer<typeof ShellSnapshot>;

export const ThreadSnapshot = z.object({
  thread: ThreadView,
  runs: z.array(RunView),
  messages: z.array(MessageView),
  items: z.array(ItemView),
  asks: z.array(AskView),
  checkpoints: z.array(CheckpointView),
  hasOlder: z.boolean(),
});
export type ThreadSnapshot = z.infer<typeof ThreadSnapshot>;

const SubscriptionId = z.string().check(z.minLength(1), z.maxLength(64));

// Client → server

export const StreamTarget = z.discriminatedUnion("stream", [
  z.object({ stream: z.literal("shell") }),
  z.object({ stream: z.literal("thread"), threadId: ThreadId }),
  /** A terminal's output: its scrollback first, then live chunks (08). */
  z.object({ stream: z.literal("terminal"), terminalId: TerminalId }),
]);
export type StreamTarget = z.infer<typeof StreamTarget>;

export const ClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("hello"), handshake: Handshake }),
  z.object({ type: z.literal("command"), command: CommandEnvelope }),
  z.object({
    type: z.literal("subscribe"),
    subscriptionId: SubscriptionId,
    target: StreamTarget,
    /** Last sequence the client applied; the server replays from there or sends a reset. */
    afterSequence: z.optional(Sequence),
  }),
  z.object({ type: z.literal("unsubscribe"), subscriptionId: SubscriptionId }),
  z.object({ type: z.literal("call"), call: ServiceCall }),
  /** Liveness probe: the server answers with `pong` at once. */
  z.object({ type: z.literal("ping"), id: z.string().check(z.maxLength(64)) }),
]);
export type ClientMessage = z.infer<typeof ClientMessage>;

// Server → client

export const ServerMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("welcome"), handshake: Handshake, server: ServerInfo }),
  z.object({ type: z.literal("commandResult"), result: CommandResult }),
  z.object({
    type: z.literal("snapshot"),
    subscriptionId: SubscriptionId,
    /** Sequence the snapshot reflects; later events continue from it. */
    sequence: Sequence,
    /** True when it replaces state the client already had (after a gap). */
    reset: z.boolean(),
    data: z.union([ShellSnapshot, ThreadSnapshot]),
  }),
  z.object({
    type: z.literal("events"),
    subscriptionId: SubscriptionId,
    events: z.array(EventEnvelope),
  }),
  z.object({
    type: z.literal("live"),
    subscriptionId: SubscriptionId,
    itemId: ItemId,
    /** UTF-16 offset in the item's text where `text` starts; item text only ever grows. */
    offset: z.int().check(z.nonnegative()),
    text: z.string(),
  }),
  z.object({ type: z.literal("resync-item"), subscriptionId: SubscriptionId, itemId: ItemId }),
  z.object({
    type: z.literal("terminal-output"),
    subscriptionId: SubscriptionId,
    terminalId: TerminalId,
    data: z.string(),
    /** True for the scrollback sent on subscribe: it replaces what the client shows. */
    reset: z.boolean(),
  }),
  z.object({
    type: z.literal("terminal-exit"),
    subscriptionId: SubscriptionId,
    terminalId: TerminalId,
    exitCode: z.nullable(z.int()),
  }),
  z.object({ type: z.literal("heartbeat"), at: EpochMs }),
  z.object({ type: z.literal("reply"), reply: ServiceReply }),
  z.object({ type: z.literal("pong"), id: z.string().check(z.maxLength(64)) }),
  z.object({
    type: z.literal("subscriptionError"),
    subscriptionId: SubscriptionId,
    error: WireError,
  }),
  z.object({ type: z.literal("fatal"), error: WireError }),
]);
export type ServerMessage = z.infer<typeof ServerMessage>;
