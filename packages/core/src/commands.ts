import type {
  ArtifactFormat,
  ArtifactId,
  CheckpointId,
  ClientCommand,
  Connector,
  CustomModuleView,
  DomainEvent,
  ErrorCode,
  IdKind,
  IdOf,
  InstanceId,
  InstanceView,
  JobId,
  LocalMcpServer,
  ModelCatalog,
  ModelDefault,
  ProjectId,
  RunId,
  RuntimeMode,
  ScheduleId,
  SkippedFile,
  StartIn,
  ThreadId,
  UsageLimit,
} from "@codeforge/contracts";
import type { AdapterEvent, TurnFailure } from "./adapter.ts";
import type { JobPayloads, JobType, NewJob } from "./ports.ts";

/**
 * `project.create` as the decider sees it: the server has resolved the path and checked it on
 * disk first, because a decider does no I/O.
 */
export interface ProjectCreateChecked {
  type: "project.create";
  payload: {
    rootPath: string;
    rootKey: string;
    name: string;
    pathCheck: "ok" | "missing" | "not-directory";
    /** Only the server sets this, for its "No project" project; a client's command cannot. */
    scratch?: boolean;
  };
}

/** project.relocate after the server checked the new folder, as for project.create. */
export interface ProjectRelocateChecked {
  type: "project.relocate";
  payload: {
    projectId: ProjectId;
    rootPath: string;
    rootKey: string;
    pathCheck: "ok" | "missing" | "not-directory";
  };
}

/** Commands only the server submits; clients can never send these. */
export type InternalCommand =
  | { type: "run.begin"; payload: { runId: RunId } }
  | {
      type: "adapter.report";
      payload: { runId: RunId; attempt: number; events: AdapterEvent[] };
    }
  | { type: "job.succeeded"; payload: { jobId: JobId; jobType: JobType } }
  | {
      type: "job.failed";
      payload: {
        jobId: JobId;
        jobType: JobType;
        runId?: RunId | undefined;
        failure: TurnFailure;
        /** The failed job's payload, for job types whose failure is recorded somewhere. */
        job?: { [T in JobType]: { type: T; payload: JobPayloads[T] } }[JobType];
      };
    }
  /**
   * The run's provider process is gone. It continues (resume) when the provider can resume and the
   * recovery cap allows; otherwise it fails.
   */
  | { type: "run.lost"; payload: { runId: RunId; failure: TurnFailure } }
  /** A provider-generated thread title arrived (05 rule 20). */
  | { type: "thread.autoTitle"; payload: { threadId: ThreadId; title: string } }
  /** The run's stored conversation no longer exists; it goes on in a new one (05 rule 15). */
  | { type: "run.conversationLost"; payload: { runId: RunId } }
  /** A usage-limited run's scheduled retry time came (05 rule 17). */
  | { type: "run.retryDue"; payload: { runId: RunId; at: number } }
  /** A scheduled task's planned time came (M8). */
  | { type: "schedule.due"; payload: { scheduleId: ScheduleId; at: number } }
  /** Settle a live run as interrupted without the provider: shutdown or a force stop. */
  | { type: "run.abandon"; payload: { runId: RunId; reason: "shutdown" | "force-stop" } }
  /** The liveness watchdog saw no progress. */
  | {
      type: "run.noResponse";
      payload: { runId: RunId; kind: "silent" | "stop-unacknowledged" };
    }
  /** A run reported as silent showed progress again, or ended. */
  | { type: "run.responding"; payload: { runId: RunId } }
  | { type: "thread.pauseQueue"; payload: { threadId: ThreadId; reason: "stop" | "recovery" } }
  /** The capture job's outcome. */
  | {
      type: "checkpoint.record";
      payload: {
        checkpointId: CheckpointId;
        outcome:
          | {
              kind: "captured";
              commit: string;
              tree: string;
              parentId: CheckpointId | null;
              skipped: SkippedFile[];
            }
          | { kind: "failed"; error: string; unavailable: boolean };
      };
    }
  /** The rollback job finished its side effects (the provider was rolled back first). */
  | {
      type: "rollback.complete";
      payload: {
        threadId: ThreadId;
        /** Null: the files were left as they are. */
        checkpointId: CheckpointId | null;
        runIds: RunId[];
        /** Undefined: the conversation is unchanged (restore files only). */
        nativeSessionId?: string | null;
        written: number;
        deleted: number;
        /** The conversation was rolled back but the files could not be written. */
        filesError?: string;
      };
    }
  | {
      type: "worktree.result";
      payload:
        | { threadId: ThreadId; path: string }
        | { threadId: ThreadId; error: string }
        /** A defaulted worktree on a project that is not a git repository (decision 246). */
        | { threadId: ThreadId; projectFolder: true };
    }
  /** Server health checks: built-in accounts on first boot, CLI detection, sign-in, models. */
  | { type: "instance.seed"; payload: { instances: InstanceView[] } }
  | {
      type: "instance.health";
      payload: {
        instanceId: InstanceId;
        available: boolean;
        detail: string | null;
        cliVersion: string | null;
        capabilities: InstanceView["capabilities"];
      };
    }
  | {
      type: "instance.auth";
      payload: {
        instanceId: InstanceId;
        authState: InstanceView["authState"];
        identity: string | null;
        gateway?: string | null;
      };
    }
  | { type: "instance.catalog"; payload: { instanceId: InstanceId; catalog: ModelCatalog } }
  /** The claude.ai connectors a session of the account reported (decision 272). */
  | { type: "instance.connectors"; payload: { instanceId: InstanceId; connectors: Connector[] } }
  /** This machine's MCP servers for an account, with the states its sessions read (decision 280). */
  | { type: "instance.localMcp"; payload: { instanceId: InstanceId; servers: LocalMcpServer[] } }
  /** The account's usage windows as its provider reports them outside a turn (decision 256). */
  | { type: "instance.limits"; payload: { instanceId: InstanceId; limits: UsageLimit[] } }
  /** The handoff summary went out with a turn: the fresh conversation now has the context. */
  | { type: "thread.handoffDone"; payload: { threadId: ThreadId } }
  /** A note in the thread's timeline from work outside a run (git commit, push, PR). */
  | {
      type: "thread.notice";
      payload: {
        threadId: ThreadId;
        level: "info" | "warning" | "error";
        code: string;
        textKey: string;
        params?: Record<string, string | number>;
        action?: "review-hooks" | "sign-in-gh" | "apply-theme";
      };
    }
  /**
   * An HTML page an agent shows in the thread (`show_page`), or a version of an artifact
   * (`save_artifact`, decision 360); the server stored its content as `page`.
   */
  | {
      type: "thread.page";
      payload: {
        threadId: ThreadId;
        page: string;
        title: string;
        bytes: number;
        artifact?: ArtifactId;
        version?: number;
        format?: ArtifactFormat;
      };
    }
  /**
   * An agent starts a thread beside its own with a first message (`start_thread`, decision 381):
   * in the same project, on the same account and model, in a worktree of its own, and in no
   * higher a mode than the thread that started it.
   */
  | {
      type: "thread.spawn";
      payload: { parentThreadId: ThreadId; title: string; prompt: string };
    }
  /** A board module an agent saved (`save_module`, decision 319); the server built the record. */
  | { type: "module.save"; payload: { module: CustomModuleView } };

/** thread.promote after the server checked the thread's folder, as for project.create. */
export interface ThreadPromoteChecked {
  type: "thread.promote";
  payload: {
    threadId: ThreadId;
    name: string;
    rootPath: string;
    rootKey: string;
    pathCheck: "ok" | "missing" | "not-directory";
  };
}

export type DecidableCommand =
  | Exclude<ClientCommand, { type: "project.create" | "project.relocate" | "thread.promote" }>
  | ProjectCreateChecked
  | ProjectRelocateChecked
  | ThreadPromoteChecked
  | InternalCommand;

export interface NewEvent {
  event: DomainEvent;
  projectId?: ProjectId | undefined;
  threadId?: ThreadId | undefined;
  runId?: RunId | undefined;
  /** Server-only facts the reducer stores but clients never see (native refs, root keys). */
  meta?: { nativeRef?: string; rootKey?: string };
}

/** Provider instances as deciders may see them (configured outside the database until M5). */
export interface InstanceLookup {
  get(id: InstanceId): {
    available: boolean;
    enabled: boolean;
    resume: boolean;
    steer: boolean;
    rollback: "none" | "conversation";
    kind?: string;
    runtimeModes?: readonly string[];
    /** The model ids its catalog lists; absent when the catalog is not known. */
    models?: readonly string[];
    /** Its usage windows as last reported (05 rule 17). */
    limits?: readonly { exceeded: boolean; resetAt: number | null }[];
  } | null;
  readonly defaultId: InstanceId;
}

/** The server's defaults for new threads (decision 246), read from its settings. */
export interface ThreadDefaults {
  model: ModelDefault | null;
  fallback: ModelDefault | null;
  runtimeMode: RuntimeMode;
  startIn: StartIn;
}

export const NO_THREAD_DEFAULTS: ThreadDefaults = {
  model: null,
  fallback: null,
  runtimeMode: "supervised",
  startIn: "project",
};

export type Decision =
  | { kind: "accept"; events: NewEvent[]; jobs: NewJob[]; createdIds: string[] }
  | { kind: "reject"; code: ErrorCode; message: string }
  /** A guarded command whose condition no longer holds: no effect, not an error. */
  | { kind: "drop"; reason: string };

export interface DecideContext {
  now: number;
  newId<K extends IdKind>(kind: K): IdOf<K>;
  instances: InstanceLookup;
  threadDefaults: ThreadDefaults;
}

export const reject = (code: ErrorCode, message: string): Decision => ({
  kind: "reject",
  code,
  message,
});

export const accept = (events: NewEvent[], jobs: NewJob[] = [], createdIds: string[] = []) =>
  ({ kind: "accept", events, jobs, createdIds }) satisfies Decision;
