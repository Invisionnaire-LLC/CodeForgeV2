# 04 — Orchestration Core

The heart of the server. Aim for 8–12k lines total including tests' helpers. If it is growing past
that, a feature is leaking into the core: move it to a command plus job on top.

## Model in one paragraph

Clients and adapters submit **commands**. A pure **decider** looks at current state and returns
**events**, plus **jobs** (side effects to run later). One **commit** function writes events,
updates current-state tables (**projections**), stores the command's **receipt**, and inserts the
jobs, all in one database transaction, then publishes the events to subscribers. A **job runner**
performs side effects after commit and reports outcomes back as commands. A command acknowledgement
therefore means "intent recorded", not "the agent has done it".

## Rules (MUST)

1. The decider does no I/O, reads no clock and generates no ids. Time and ids come in as inputs.
2. Nothing outside the commit function writes domain tables.
3. No external I/O inside a transaction.
4. Every command carries a client-generated command id. Re-sending the same id returns the
   stored result and has no second effect.
5. Commits for one thread are serialized; different threads commit concurrently.
6. Publishing happens strictly after commit. A subscriber never sees an event that was rolled back.
7. Events are append-only, sequenced per environment, and retained for a bounded window. A
   retained event must stay decodable after upgrades: schema changes are additive or ship a
   migration that rewrites retained events.
8. Projections are authoritative. The system never needs to rebuild them from the event log. A
   maintenance routine may re-derive derived fields from projections only.

## Commands (closed set; full catalog with payloads and rejections in 14)

There are two kinds of client call, and the difference matters:

- **Domain commands** change durable state. They go through decide → commit, carry a command id,
  produce events and are replayed to every client through the streams.
- **Service calls** read state or act on the workspace without changing domain tables: list
  files, read a file, git status, diff, terminal input, open in editor. They are plain
  request/response handlers with a permission scope and no receipt. When a service call has a
  result the timeline should show (a commit, a push, a pull request), the handler submits a domain
  command afterwards to record a notice; it never writes domain tables itself.

| Group | Domain commands | Notes |
|---|---|---|
| Project | create, update, reorder, remove | remove archives threads, never deletes files |
| Project action | create, update, import, reorder, delete | the action list is project state; running one is a service call |
| Thread | create, rename, set-model, set-instance, set-runtime-mode, set-interaction-mode, set-binding, archive, unarchive, pin, unpin, mark-read, delete | set-model while a run is active applies at the next turn unless the provider supports live change |
| Run | send, cancel-queued, resume-queue, steer, interrupt (with optional force), retry | send creates a run (queued if busy) |
| Ask | respond | approve/deny/answer, idempotent |
| Plan | implement | leave plan mode and start a run that carries the plan |
| Checkpoint | rollback, restore-files | provider-aware, see 07 |
| Provider instance | add, update, enable, disable, remove | auth checks and catalog refresh are jobs |
| Device | create-pairing, cancel-pairing, set-scopes, revoke | redeeming a code is an HTTP endpoint, not a command |
| Settings | patch | scoped: environment or project |
| Internal | adapter-report, job-succeeded, job-failed, session-lost, set-title | only the server may submit |

Each command has: a schema (contracts), a permission scope (08), a decider function, and tests.
The decider returns either events (+jobs) or a typed rejection with a stable code
(for example `thread_busy`, `capability_unsupported`, `run_not_current`).

## Events

Past-tense facts with a schema version and the ids of the entities they touch. Families: project.*,
thread.*, run.* (queued, started, status-changed, completed, failed, interrupted),
item.* (opened, updated, closed), ask.* (opened, resolved, dismissed), checkpoint.* (pending,
captured, failed), session.* (updated, lost), notice.*.

Each event type has exactly one reducer function that updates projection tables. Reducers are
small and mechanical; use shared helpers for insert-or-update. Do not put business decisions in
reducers.

## Projections (tables)

projects, threads, runs, messages, items, asks, checkpoints, sessions, provider instances cache,
devices. Each is the current state, indexed for the queries the streams in 08 need (thread list by
project and activity; items by thread and sequence; open asks by thread).

## Streaming output

- Agents emit many small text/output deltas. **Never write one transaction per delta.**
- Adapter events are consumed through a **batch committer**: it collects events for up to a short
  window (tens of milliseconds) or a size limit, then commits them in one transaction. Under load
  the window grows slightly; under idle it is immediate.
- Raw text deltas are also fanned out directly to subscribers viewing that thread, without
  persistence. Command output deltas go only to clients that have that command item expanded
  (they subscribe to it), and are never written to the event log; the item keeps a capped
  head and tail. The persisted item is updated at coalesced intervals and finalized
  at item end. A client that reconnects mid-item receives the latest persisted state plus new
  deltas.
- Slow subscribers: each has a bounded buffer. When full, intermediate deltas are dropped or
  coalesced and the client is told to resync that item. Memory never grows without bound.

## Guarded commits

Adapters and jobs race with interrupts, restarts and rollbacks. Provide a commit variant that
writes only if a stated condition still holds at commit time (for example "run X is still the
current attempt", or "no other thread owns this native session") and otherwise returns "dropped".
Late events for a superseded attempt are discarded this way.

## Jobs

A job is a durable row: id, thread id (its lane), type, payload, status (pending / running /
done / failed / retired), attempts, nextRunAt, lastError.

| Job type | Does |
|---|---|
| turn-start | open or reuse a session; deliver the user message |
| turn-interrupt | cancel; **only after the provider has signalled the turn started** |
| turn-steer | deliver a steering message to the live turn |
| ask-respond | deliver the user's answer to the provider |
| session-detach | stop a session and revoke its credentials |
| runtime-continue | resume a thread after process loss or server restart |
| checkpoint-capture | snapshot the workspace after a turn ends |
| rollback | provider rollback first, then file restore |
| maintenance | janitor, title generation, pruning |

Runner rules:
- **Lanes:** jobs for one thread run one at a time, in order. Different threads run in parallel
  up to a global concurrency cap.
- **Retry:** bounded attempts with exponential backoff and jitter. Retry only errors the job type
  declares retryable. After the cap, submit `job-failed` so the UI shows a visible failure.
- **Outcomes return as commands** (`job-succeeded` / `job-failed` / adapter reports). The job
  runner never writes domain tables itself.
- **Idempotence:** every job handler must be safe to run twice (a crash can occur after the side
  effect and before the row is marked done).

## Recovery on boot (MUST be tested by crashing)

0. Reap survivors: the server records the process-group or job-object id of every agent and
   terminal it spawns durably at spawn time. Before anything else, kill any recorded tree that is
   still alive (verify it is the same process by start time), then clear the records.
1. Mark all sessions as lost (their processes are gone).
2. For each job in `running`: if it is tied to a provider process that no longer exists, mark it
   `retired` — never replay it; otherwise return it to `pending`.
3. For each thread with a run in `starting/running/waiting`: enqueue `runtime-continue` only if
   the provider supports resume **and** the run was not waiting on an Ask, not stopped by the
   user, not on an archived thread, and has not already been recovered more than a small cap of
   consecutive times (a turn that crashes the server must not loop forever). Otherwise end the
   run: `process_lost` (or `interrupted` if a stop was accepted). Continuations start only after
   the server reports ready.
3a. Queued runs on every recovered thread are **paused** (see Queueing).
4. Dismiss Asks that belonged to lost sessions unless the adapter can re-open them.
5. Resume the runner. Subscribers reconnect and resync from sequence numbers.

If a provider process dies while the server stays up, the same path runs for that session
(`session-lost`), with a visible notice and a capped number of automatic continues per run.

## Queueing, steering, interrupting

- **Queue:** messages sent during an active run become queued runs; they start in order after the
  active run is fully settled (provider turn ended and checkpoint decision made, or capture timed
  out). Slash commands and skill invocations are always queued, never steered.
- **Paused queue:** after a user Stop, or after recovery from a restart or crash, the queue
  pauses. Queued runs stay visible in order and start only when the user resumes the queue or
  sends a new message. Auto-starting queued work right after the user pressed Stop is the
  opposite of their intent.
- **Steer:** delivered to the live turn only if the adapter declares steering. The message is
  pending until the provider confirms the agent read it. If the turn ends before the agent reads
  it, the message goes **back into the queue at its original position**; it is never lost. A send
  that races a Stop becomes a queued message.
- **Steer ordering:** text the agent produced before reading a steer stays above the steer in the
  timeline. A reply segment cut off by a steer is marked stopped. A session that accepted a steer
  and was then stopped must still resume normally.
- **Interrupt (Stop):** if no turn-started signal exists yet, the interrupt waits for it
  (bounded), then proceeds. Stop never waits behind a steer the provider is holding. Once a Stop is
  accepted the run ends `interrupted`, even if the provider then reports normal completion. Stop
  settles all open items (as `stopped`), subagents and Asks. A message stopped before the provider
  started it returns to the composer for editing.
- **Force stop:** if the provider does not acknowledge a Stop within a bound, the UI offers Force
  stop: kill the session's whole process tree, then settle the run as interrupted. The next send
  opens a fresh session (resuming the native conversation if possible).

## Liveness watchdog

"Running forever" is the most common failure class in this kind of app. Every run has a watchdog:

- If the provider process exits before its first protocol frame, the run fails with the exit
  reason and the last lines of its stderr (sanitized).
- A request to the provider that is never answered fails after a bound.
- Provider-reported retries and keepalives count as progress; real silence beyond a bound (long,
  and longer while a tool is executing) shows a "no response" notice with Stop and Force stop.
- An unknown provider error code still ends the turn as failed; it is never ignored.

## Compaction

Providers compact their context automatically (and some on request). Compaction is a busy state
like a run: queued messages wait for it and keep their order, a steer during compaction is
queued, and a compaction item opens and settles with it. Instructions CodeForge injects must not
be duplicated after a compaction. Rollback across a compaction boundary is allowed only if the
provider can rewind past it; otherwise it is rejected as `capability_unsupported`.

## Changing settings mid-session

Changing the model, effort, title, mode or any option of a thread must not restart its session or
end its background work. The adapter applies the change at the next turn (or live, if it declares
live change). An account change sent while a run is active waits for the run to settle.

## Settling

Every terminal path — complete, interrupt, provider error, process exit, server shutdown — must
close open items, subagents and Asks, and write a final run state. A test enumerates the paths.

## Background work

Providers may keep working after a turn ends (background tasks, subagents). Adapters report
`pendingBackgroundWork`; the session manager does not idle-stop such sessions, and updates from
background work attach to their own item or subagent, never to "the active run". Lost background
work is reported and shown as a notice.

## Session manager

Owns session lifetime keyed by (instance, thread): open lazily, reuse for follow-up runs, stop
after an idle timeout (never while background work is pending, however old), supervise the
process (exit detection, bounded restarts), and inject any CodeForge tools the thread should
expose (M8).

**Process containment.** Spawn each agent (and each terminal) in its own process group on
POSIX or a job object on Windows. Closing a session kills the whole tree, escalating from a polite
signal to a forced kill after a short grace period. Children must die if the server dies (job
object kill-on-close; parent-death signal or pipe-close watch on POSIX). Record the group id
durably at spawn so boot can reap survivors. Kill only trees the server spawned.

**Child environment.** Start from the server's environment, then remove: variables the instance
did not configure for that provider (credentials of other accounts), the server's own tokens and
secrets, Electron's run-as-Node variable (otherwise agents start Electron apps as plain Node), and
the variables a provider CLI sets to mark its own nested children (otherwise a server launched
from inside an agent session joins that session). Then add the instance's configured variables. It exposes `startupPhase` only when a protocol signal says so,
never from a timer. Nothing an adapter emits during session open is visible to users because the
session is not attached yet; turn start republishes the session record.

## Size and maintainability guards

- One file per command group for deciders; one file per table for reducers.
- A file above ~600 lines needs a split or a written reason.
- Features beyond the v1 command set add commands, events, reducers and jobs; they never add
  special cases inside existing deciders.
