import type {
  AskAnswer,
  AskDetail,
  AskKind,
  AskOption,
  AskQuestion,
  ConnectorsOff,
  ErrorCode,
  ItemKind,
  ItemPayload,
  ItemStatus,
  ModelSelection,
  RunId,
  RunStartup,
  RuntimeMode,
  SessionId,
  ThreadId,
  UsageLimit,
} from "@codeforge/contracts";

/** Ties an adapter event to the run attempt it belongs to; late events for old attempts drop. */
export interface TurnRef {
  runId: RunId;
  attempt: number;
}

export interface TurnFailure {
  code: ErrorCode;
  message: string;
  resetAt?: number;
}

/** The closed set of normalized events adapters emit (05, 14). */
export type AdapterEvent =
  | ({ type: "turn-updated"; phase: "started" } & TurnRef)
  /** What the provider is doing before the started turn's first output; null once it answered. */
  | ({ type: "startup-updated"; startup: RunStartup | null } & TurnRef)
  /**
   * `nativeTurnRef`: the provider's identity for the end of this turn in its conversation, so a
   * rollback can address it absolutely (07), never as "N turns back".
   */
  | ({ type: "turn-updated"; phase: "ended"; nativeTurnRef?: string } & TurnRef)
  | ({
      type: "turn-updated";
      phase: "failed";
      failure: TurnFailure;
      nativeTurnRef?: string;
    } & TurnRef)
  | ({
      type: "item-updated";
      nativeRef: string;
      /** Required when the item first appears. */
      kind?: ItemKind;
      status: ItemStatus;
      /** Shallow patch over the item's payload. */
      payload?: ItemPayload;
      /** A subagent's own work: the native ref of the subagent item it belongs to (05 rule 14). */
      parentNativeRef?: string;
    } & TurnRef)
  | ({ type: "output-delta"; nativeRef: string; text: string } & TurnRef)
  /** The agent is at work on something it cannot show yet, such as a tool call it is writing. */
  | ({ type: "activity" } & TurnRef)
  | ({
      type: "ask-opened";
      nativeRef: string;
      kind: AskKind;
      prompt: string;
      detail: AskDetail;
      options: AskOption[];
      questions: AskQuestion[];
    } & TurnRef)
  /** The provider withdrew an ask it had raised (for example the tool call was cancelled). */
  | ({ type: "ask-resolved"; nativeRef: string; resolution: "withdrawn" } & TurnRef)
  /** The provider's own conversation id, kept so a later session can resume it. */
  | ({ type: "session-updated"; nativeSessionId: string } & TurnRef)
  /** The agent read a message steered into the running turn. */
  | ({ type: "steer-updated"; messageId: string; state: "delivered" } & TurnRef)
  /** How full the context window is (input tokens of the latest model call) and its size. */
  | ({ type: "usage-updated"; contextUsed: number; contextWindow: number | null } & TurnRef)
  /** The account's usage windows, as the provider reports them (05 rule 17). */
  | ({ type: "limits-updated"; limits: UsageLimit[] } & TurnRef)
  | ({ type: "error"; failure: TurnFailure; fatal: boolean } & TurnRef);

/**
 * An image the provider reports: a file on this computer, or its bytes. The server keeps a copy
 * and gives its name, or null when it is not an image it can show (decision 329).
 */
export type ReportedImage = { path: string } | { base64: string };
export type KeepImage = (source: ReportedImage) => string | null;

export interface Capabilities {
  resume: boolean;
  steer: boolean;
  rollback: "none" | "conversation";
  runtimeModes: readonly RuntimeMode[];
  /** The model can change between turns without a new session. */
  liveModelChange?: boolean;
  /** Reports token usage and the context window size. */
  usage?: boolean;
  attachments?: { images: boolean; files: boolean };
  /** A conversation rollback may reach back past a compaction (04, compaction). */
  rollbackPastCompaction?: boolean;
  /** Has `sideCall`. */
  oneShot?: boolean;
}

/**
 * CodeForge's own tools for one thread (M8): an MCP server over streamable HTTP on this computer's
 * loopback. The bearer token in `headers` names the thread, so a tool acts on that thread only.
 */
export interface ToolServer {
  /** The server's name as agents see it (tools become `mcp__<name>__<tool>` in Claude). */
  name: string;
  url: string;
  headers: Record<string, string>;
  /** Its tool names, for providers that allow tools up front. */
  tools: readonly string[];
}

interface OpenSessionOptions {
  sessionId: SessionId;
  threadId: ThreadId;
  /** Canonical working directory, fixed for the session's life. */
  cwd: string;
  runtimeMode: RuntimeMode;
  /** The provider's conversation to resume, when the adapter can resume. */
  resumeRef?: string | undefined;
  modelSelection?: ModelSelection | undefined;
  /** CodeForge's tools for the thread; the adapter passes them on where the agent takes them. */
  toolServer?: ToolServer | undefined;
}

export interface TurnAttachment {
  name: string;
  mime: string;
  kind: "image" | "file";
  path: string;
}

/**
 * The text an agent gets for attached files it reads itself (images go inline where the provider
 * takes them): their paths in the data directory, outside the project.
 */
export function withFileList(text: string, files: readonly TurnAttachment[]): string {
  if (files.length === 0) return text;
  const list = files.map((f) => `- ${f.name}: ${f.path}`).join("\n");
  return `${text}\n\nAttached files (read them from these paths; they are outside the project):\n${list}`;
}

export interface StartTurnInput extends TurnRef {
  text: string;
  /** Continue a run whose process was lost, in the resumed conversation. */
  continuation?: boolean;
  /** Files sent with the message: paths in the data directory, never in the project (05 rule 12). */
  attachments?: readonly TurnAttachment[] | undefined;
  /** The thread's current choices, applied from this turn on (05 rule 7: never "default"). */
  modelSelection?: ModelSelection | undefined;
  runtimeMode?: RuntimeMode | undefined;
}

/** A message for the running turn; the adapter reports `steer-updated` once the agent read it. */
interface SteerMessage {
  messageId: string;
  text: string;
  attachments?: readonly TurnAttachment[] | undefined;
}

/** A thread's mode as a session takes it: CodeForge's own, and the agent's where it has modes. */
interface SessionMode {
  runtimeMode: RuntimeMode;
  agentMode: string | null;
}

export interface ProviderSession {
  readonly sessionId: SessionId;
  /**
   * Set when the conversation asked for (`resumeRef`) no longer exists and this session started a
   * new one: the core then sends a summary of the thread first (05 rule 15). A transient failure
   * to resume rejects `openSession` instead, so the reference is kept for a later try.
   */
  readonly resumeLost?: boolean;
  startTurn(input: StartTurnInput): Promise<void>;
  interrupt(turn: TurnRef): Promise<void>;
  /** Delivers the user's answer to an ask, by the ask's native reference. */
  respond(nativeRef: string, answer: AskAnswer): Promise<void>;
  /** Delivers a message into the running turn (adapters declaring `steer` only). */
  steer(turn: TurnRef, message: SteerMessage): Promise<void>;
  /**
   * Takes the thread's mode while a turn runs, so the agent's next action follows it and not the
   * mode the turn started with (decision 221). Absent where a mode can only change with a turn.
   */
  applyMode?(mode: SessionMode): Promise<void>;
  /**
   * Whether subagents work on in this session after their turn ended: it is then not idle
   * (decision 357).
   */
  backgroundWork?(): boolean;
  /** Force stop: end the provider's whole process tree now. */
  kill(): Promise<void>;
  close(): Promise<void>;
  onEvent(listener: (event: AdapterEvent) => void): () => void;
  /** Fires once when the session can no longer run turns (process exit, close). */
  onExit(listener: (reason: string) => void): () => void;
}

export interface ConversationRollback {
  cwd: string;
  /** The conversation to roll back (the stored resume reference). */
  resumeRef: string;
  /** The end of the last turn to keep. */
  toTurnRef: string;
}

export interface ProviderAdapter {
  readonly kind: string;
  readonly capabilities: Capabilities;
  openSession(options: OpenSessionOptions): Promise<ProviderSession>;
  /**
   * Adapters declaring `rollback: "conversation"`: returns the resume reference of a conversation
   * that ends at `toTurnRef`. Retrying with the same target gives the same conversation.
   */
  rollbackConversation?(input: ConversationRollback): Promise<string>;
  /**
   * A one-shot, non-agentic call (05 rule 20): no tools, hooks, plugins, tool servers or stored
   * conversation; the account's own settings still apply. Resolves to the model's text.
   */
  sideCall?(input: SideCallInput): Promise<string>;
  /**
   * Claude: turns the account's claude.ai connectors off or on in every session open on this
   * adapter (decision 272). A session that refuses keeps them as they were until it ends.
   */
  applyConnectors?(off: ConnectorsOff): Promise<void>;
  /**
   * Claude: brings every session open on this adapter to the account's turned-on local MCP
   * servers, given with their full configuration (decision 280) for the session's thread, whose
   * project may have servers of its own (decision 311).
   */
  applyLocalMcp?(on: (threadId: ThreadId) => Record<string, LocalMcpConfig>): Promise<void>;
}

/**
 * A local MCP server as Claude Code or the Claude desktop app sets it up. It holds secrets (env
 * values, headers), so it never leaves the server.
 */
export type LocalMcpConfig =
  | { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> }
  | { type: "http" | "sse"; url: string; headers?: Record<string, string> };

interface SideCallInput {
  cwd: string;
  prompt: string;
  /** Images the prompt refers to; dropped on a retry if the model rejects them. */
  images?: readonly TurnAttachment[];
  timeoutMs?: number;
}
