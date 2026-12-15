import type { ErrorCode } from "@codeforge/contracts";
import type { Clock, IdGenerator, Logger, Scheduler } from "@codeforge/shared";
import type { Engine } from "./engine.ts";
import type { JobPayloads, JobRow, JobStore, JobType } from "./ports.ts";

/** A job failure with a stable code; `retryable` only for errors the job type declares so. */
export class JobError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  constructor(code: ErrorCode, message: string, retryable = false) {
    super(message);
    this.name = "JobError";
    this.code = code;
    this.retryable = retryable;
  }
}

export type JobHandler<T extends JobType> = (payload: JobPayloads[T]) => Promise<void>;
type JobHandlers = { [T in JobType]: JobHandler<T> };

export interface JobRunnerDeps {
  store: JobStore;
  handlers: JobHandlers;
  engine: Engine;
  clock: Clock;
  scheduler: Scheduler;
  ids: IdGenerator;
  logger: Logger;
  concurrency: number;
  maxAttempts?: number;
  baseBackoffMs?: number;
  /** Jitter source in [0, 1); injected so tests are deterministic. */
  random?: () => number;
}

export interface JobRunner {
  /** Look for runnable jobs now. Called after commits that insert jobs. */
  kick(): void;
  /** Resolves once no job is running and none is due. For tests and shutdown. */
  drain(): Promise<void>;
  stop(): Promise<void>;
}

const SCAN_LIMIT = 500;

export function createJobRunner(deps: JobRunnerDeps): JobRunner {
  const { store, handlers, engine, clock, scheduler, ids, logger } = deps;
  const maxAttempts = deps.maxAttempts ?? 3;
  const baseBackoffMs = deps.baseBackoffMs ?? 500;
  const random = deps.random ?? Math.random;
  const busyLanes = new Set<string>();
  const inflight = new Set<Promise<void>>();
  let wakeAt: number | null = null;
  let cancelWake: (() => void) | null = null;
  let stopped = false;

  function scheduleWake(at: number) {
    if (wakeAt !== null && wakeAt <= at) return;
    cancelWake?.();
    wakeAt = at;
    cancelWake = scheduler.setTimeout(
      () => {
        wakeAt = null;
        cancelWake = null;
        kick();
      },
      Math.max(0, at - clock.now()),
    );
  }

  function kick() {
    if (stopped) return;
    const now = clock.now();
    const seenLanes = new Set<string>();
    for (const job of store.pending(SCAN_LIMIT)) {
      const lane = job.threadId ?? job.id;
      // Only the oldest pending job of a lane is a candidate: lanes run in order.
      if (seenLanes.has(lane)) continue;
      seenLanes.add(lane);
      if (busyLanes.has(lane)) continue;
      if (job.nextRunAt > now) {
        scheduleWake(job.nextRunAt);
        continue;
      }
      if (inflight.size >= deps.concurrency) break;
      start(job, lane);
    }
  }

  function start(job: JobRow, lane: string) {
    busyLanes.add(lane);
    store.markRunning(job.id, clock.now());
    const attempt = job.attempts + 1;
    const run = (async () => {
      try {
        await (handlers[job.type] as JobHandler<JobType>)(job.payload);
        store.markDone(job.id, clock.now());
        engine.submit(ids.next("command"), {
          type: "job.succeeded",
          payload: { jobId: job.id, jobType: job.type },
        });
      } catch (error) {
        const jobError =
          error instanceof JobError
            ? error
            : new JobError("internal", error instanceof Error ? error.message : String(error));
        if (jobError.retryable && attempt < maxAttempts) {
          const backoff = baseBackoffMs * 2 ** (attempt - 1);
          const jitter = Math.floor(backoff * 0.2 * random());
          store.markRetry(job.id, clock.now() + backoff + jitter, jobError.message);
          logger.warn("job will retry", { jobId: job.id, type: job.type, attempt });
        } else {
          store.markFailed(job.id, jobError.message);
          logger.error("job failed", {
            jobId: job.id,
            type: job.type,
            code: jobError.code,
            error: jobError.message,
          });
          engine.submit(ids.next("command"), {
            type: "job.failed",
            payload: {
              jobId: job.id,
              jobType: job.type,
              runId: "runId" in job.payload ? job.payload.runId : undefined,
              failure: { code: jobError.code, message: jobError.message },
              job: { type: job.type, payload: job.payload } as never,
            },
          });
        }
      } finally {
        busyLanes.delete(lane);
      }
    })();
    inflight.add(run);
    void run.finally(() => {
      inflight.delete(run);
      kick();
    });
  }

  return {
    kick,
    async drain() {
      while (inflight.size > 0) await Promise.allSettled([...inflight]);
    },
    async stop() {
      stopped = true;
      cancelWake?.();
      await Promise.allSettled([...inflight]);
    },
  };
}
