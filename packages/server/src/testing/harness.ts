import { DatabaseSync } from "node:sqlite";
import {
  ClientCommand,
  type CommandPayload,
  type CommandResult,
  type EventEnvelope,
  type GitHostKind,
  type InstanceView,
  type ProjectId,
  type ThreadId,
} from "@codeforge/contracts";
import {
  type Capabilities,
  createAskRespondHandler,
  createBatchCommitter,
  createCheckpointCaptureHandler,
  createEngine,
  createJobRunner,
  createModeApplyHandler,
  createReplayAdapter,
  createRetryDueHandler,
  createRollbackHandler,
  createScheduleDueHandler,
  createSessionManager,
  createThreadCleanupHandler,
  createThreadTitleHandler,
  createTurnInterruptHandler,
  createTurnStartHandler,
  createTurnSteerHandler,
  createWatchdog,
  createWorktreeCreateHandler,
  type DecidableCommand,
  type EngineDb,
  type LiveDelta,
  type ProviderAdapter,
  REPLAY_INSTANCE_ID,
  type ReplayFiles,
  type ThreadDefaults,
  type WorkspacePort,
} from "@codeforge/core";
import {
  createIdGenerator,
  createManualScheduler,
  type ManualScheduler,
  noopLogger,
} from "@codeforge/shared";
import type { z } from "zod";
import type { AccountEnv } from "../accountEnv.ts";
import { migrate } from "../db/migrations.ts";
import { createStore, type Store } from "../db/store.ts";
import { recover } from "../recovery.ts";
import { createServices, type Services, type ServicesDeps } from "../services/index.ts";
import { createTerminalManager } from "../services/terminals.ts";

export interface HarnessOptions {
  /** Wraps the store's database port, e.g. to inject a failure inside a transaction. */
  wrapDb?: (db: EngineDb) => EngineDb;
  workspaceExists?: (dir: string) => Promise<boolean>;
  /** Replaces the replay provider, e.g. with a recorded-fixture player. */
  adapter?: ProviderAdapter | ((scheduler: ManualScheduler) => ProviderAdapter);
  /** Run the liveness watchdog with these bounds. */
  watchdog?: { silenceMs: number; stopAckMs: number; checkEveryMs: number };
  /** Real git workspace I/O; by default every folder counts as "not a git repository". */
  workspace?: WorkspacePort;
  /** Lets the replay provider's `/edit` write files. */
  replayFiles?: ReplayFiles;
  /** The "title generation" setting; on by default. */
  titleGeneration?: boolean;
  /** Overrides the replay provider's declared capabilities. */
  capabilities?: Partial<Capabilities>;
  /** The replay account's model catalog. */
  catalog?: InstanceView["catalog"];
  /** More accounts, served by the replay adapter too (account-switching tests). */
  extraInstances?: InstanceView[];
  /** The server's defaults for new threads (decision 246); none by default. */
  threadDefaults?: ThreadDefaults;
}

/** No git anywhere: captures are recorded as unavailable and nothing is touched. */
const noWorkspace: WorkspacePort = {
  capture: async () => null,
  changedSince: async () => [],
  planRestore: async () => ({ written: [], deleted: [] }),
  restore: async () => ({ written: [], deleted: [] }),
  createWorktree: async () => {
    throw new Error("no git in this harness");
  },
  removeWorktree: async () => {},
  createFolder: async ({ parent, name }) => `${parent}/${name}`,
  removeFolder: async () => {},
  deleteCheckpointRefs: async () => {},
};

/**
 * The real engine, job runner, batch committer and replay provider over in-memory SQLite, on a
 * manual clock: tests advance time instead of sleeping. `crashAndRestart()` drops every live
 * session silently and boots a fresh engine over the same database, as a real restart does.
 */
export async function createHarness(options: HarnessOptions = {}) {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  await migrate(sqlite);
  const store: Store = createStore(sqlite, sqlite);
  const scheduler = createManualScheduler();
  const clock = scheduler.clock;
  const ids = createIdGenerator(clock);
  const events: EventEnvelope[] = [];
  const live: LiveDelta[] = [];

  const threadDefaults = options.threadDefaults;

  function boot() {
    const adapter =
      typeof options.adapter === "function"
        ? options.adapter(scheduler)
        : (options.adapter ??
          createReplayAdapter({
            scheduler,
            clock,
            startDelayMs: 100,
            chunkDelayMs: 20,
            ...(options.replayFiles ? { files: options.replayFiles } : {}),
            ...(options.capabilities ? { capabilities: options.capabilities } : {}),
          }));
    const db = options.wrapDb ? options.wrapDb(store) : store;
    const engine = createEngine({
      db,
      clock,
      ids,
      logger: noopLogger,
      instances: {
        // Before the seed lands, the replay account is known by its fixed id.
        get: (id) => {
          const stored = store.read.instance(id);
          if (!stored && id !== REPLAY_INSTANCE_ID) return null;
          return {
            available: stored?.available ?? true,
            enabled: stored?.enabled ?? true,
            resume: adapter.capabilities.resume,
            steer: adapter.capabilities.steer,
            rollback: adapter.capabilities.rollback,
            ...(stored?.catalog ? { models: stored.catalog.models.map((m) => m.id) } : {}),
            limits: stored?.limits ?? [],
          };
        },
        defaultId: REPLAY_INSTANCE_ID,
      },
      ...(threadDefaults ? { threadDefaults: () => threadDefaults } : {}),
    });
    const committer = createBatchCommitter({
      engine,
      scheduler,
      ids,
      logger: noopLogger,
      windowMs: 50,
    });
    const sessions = createSessionManager({
      adapterFor: (id) => (id === REPLAY_INSTANCE_ID || store.read.instance(id) ? adapter : null),
      committer,
      ids,
      now: () => clock.now(),
      logger: noopLogger,
      onSessionExit: (threadId, reason) => {
        const active = engine.read.activeRun(threadId);
        if (!active) return;
        engine.submit(ids.next("command"), {
          type: "run.lost",
          payload: { runId: active.id, failure: { code: "process_lost", message: reason } },
        });
      },
    });
    const jobDeps = {
      engine,
      sessions,
      ids,
      scheduler,
      stopGateMs: 2000,
      workspaceExists: options.workspaceExists ?? (async () => true),
    };
    const workspaceDeps = {
      engine,
      sessions,
      ids,
      scheduler,
      logger: noopLogger,
      workspace: options.workspace ?? noWorkspace,
      adapterFor: (id: string) =>
        id === REPLAY_INSTANCE_ID || store.read.instance(id as never) ? adapter : null,
      captureDeadlineMs: 0,
    };
    const runner = createJobRunner({
      store,
      engine,
      clock,
      scheduler,
      ids,
      logger: noopLogger,
      concurrency: 4,
      random: () => 0,
      handlers: {
        "turn-start": createTurnStartHandler(jobDeps),
        "turn-interrupt": createTurnInterruptHandler(jobDeps),
        "turn-steer": createTurnSteerHandler(jobDeps),
        "ask-respond": createAskRespondHandler(jobDeps),
        "mode-apply": createModeApplyHandler(jobDeps),
        "checkpoint-capture": createCheckpointCaptureHandler(workspaceDeps),
        rollback: createRollbackHandler(workspaceDeps),
        "worktree-create": createWorktreeCreateHandler(workspaceDeps),
        "thread-cleanup": createThreadCleanupHandler(workspaceDeps),
        "run-retry-due": createRetryDueHandler(jobDeps),
        "schedule-due": createScheduleDueHandler(jobDeps),
        "thread-title": createThreadTitleHandler({
          engine,
          ids,
          logger: noopLogger,
          adapterFor: (id) => (id === REPLAY_INSTANCE_ID ? adapter : null),
          enabled: () => options.titleGeneration ?? true,
        }),
      },
    });
    engine.onEvents((batch) => events.push(...batch));
    engine.onLive((delta) => live.push(delta));
    const watchdog = options.watchdog
      ? createWatchdog({ engine, scheduler, clock, ids, ...options.watchdog })
      : null;
    return { engine, runner, sessions, watchdog, adapter };
  }

  let current = boot();
  current.engine.onJobsQueued(() => current.runner.kick());
  // The replay account, as a real server seeds it on first boot.
  {
    const adapter =
      typeof options.adapter === "function" ? options.adapter(scheduler) : options.adapter;
    const caps = (
      adapter ??
      createReplayAdapter({
        scheduler,
        ...(options.capabilities ? { capabilities: options.capabilities } : {}),
      })
    ).capabilities;
    current.engine.submit(ids.next("command"), {
      type: "instance.seed",
      payload: {
        instances: [
          {
            id: REPLAY_INSTANCE_ID,
            kind: "replay",
            label: "Replay",
            enabled: true,
            available: true,
            homeDir: null,
            authState: "ok",
            identity: null,
            cliVersion: null,
            catalog: options.catalog ?? null,
            capabilities: {
              resume: caps.resume,
              steer: caps.steer,
              rollback: caps.rollback,
              runtimeModes: [...caps.runtimeModes],
              liveModelChange: caps.liveModelChange ?? false,
              usage: caps.usage ?? false,
              attachments: caps.attachments ?? { images: false, files: false },
              rollbackPastCompaction: caps.rollbackPastCompaction ?? false,
              oneShot: caps.oneShot ?? false,
            },
            sortOrder: 0,
            connectors: [],
            connectorsOff: { all: false, names: [] },
            localMcp: [],
            localMcpOn: [],
            limits: [],
            binaryPath: null,
            envAllowlist: null,
            launchArgs: null,
            accentColor: null,
            mark: null,
            customModels: [],
            gateway: null,
            hiddenModels: [],
            logo: null,
          },
          ...(options.extraInstances ?? []),
        ],
      },
    });
  }

  const submit = (command: DecidableCommand, commandId = ids.next("command")): CommandResult =>
    current.engine.submit(commandId, command, { receipt: true });

  /** thread.promote as the connection hands it on, without touching the disk. */
  const promoteChecked = (payload: CommandPayload<"thread.promote">): DecidableCommand => {
    const thread = store.read.thread(payload.threadId);
    const rootPath = thread?.worktree?.path ?? "";
    return {
      type: "thread.promote",
      payload: {
        threadId: payload.threadId,
        name: payload.name ?? thread?.title ?? "",
        rootPath,
        rootKey: rootPath.toLowerCase(),
        pathCheck: rootPath ? "ok" : "missing",
      },
    };
  };

  /** As a client sends it: parsed (defaults applied) like the connection does. */
  const client = (input: z.input<typeof ClientCommand>, commandId = ids.next("command")) => {
    const command = ClientCommand.parse(input);
    return submit(
      command.type === "project.create"
        ? {
            type: "project.create",
            payload: {
              rootPath: command.payload.rootPath,
              rootKey: command.payload.rootPath.toLowerCase(),
              name: command.payload.name ?? "project",
              pathCheck: "ok",
            },
          }
        : command.type === "project.relocate"
          ? {
              type: "project.relocate",
              payload: {
                projectId: command.payload.projectId,
                rootPath: command.payload.rootPath,
                rootKey: command.payload.rootPath.toLowerCase(),
                pathCheck: "ok",
              },
            }
          : command.type === "thread.promote"
            ? promoteChecked(command.payload)
            : command,
      commandId,
    );
  };

  /** Lets in-flight jobs make progress without waiting on jobs that wait on timers. */
  const tick = () =>
    Promise.race([current.runner.drain(), new Promise((resolve) => setImmediate(resolve))]);

  /** Runs jobs and timers until nothing is left to do. */
  async function settle(maxRounds = 2000) {
    let quiet = 0;
    for (let round = 0; round < maxRounds; round += 1) {
      await tick();
      await new Promise((resolve) => setImmediate(resolve));
      if (scheduler.pending > 0) {
        quiet = 0;
        scheduler.advance(Math.max(1, nextTimerIn()));
        continue;
      }
      quiet += 1;
      if (quiet > 3) {
        await current.runner.drain();
        if (scheduler.pending === 0) return;
      }
    }
    throw new Error("harness did not settle");
  }

  /** Milliseconds to the next due timer (the manual scheduler runs all due timers on advance). */
  function nextTimerIn() {
    const before = clock.now();
    return Math.max(0, (scheduler.nextAt?.() ?? before + 20) - before);
  }

  /** Advances time in steps, letting jobs run between steps. */
  async function advance(ms: number, step = 20) {
    for (let t = 0; t < ms; t += step) {
      await tick();
      await new Promise((resolve) => setImmediate(resolve));
      scheduler.advance(step);
    }
    await tick();
  }

  /** The server dies (its sessions and their processes with it) and boots again. */
  async function crashAndRestart() {
    current.watchdog?.stop();
    await current.runner.stop();
    await current.sessions.closeAll();
    current = boot();
    const recovered = recover(store, current.engine, ids);
    current.engine.onJobsQueued(() => current.runner.kick());
    current.runner.kick();
    return recovered;
  }

  async function project(rootPath = "/work/app"): Promise<ProjectId> {
    const result = client({ type: "project.create", payload: { rootPath } });
    if (result.status !== "accepted") throw new Error(`project.create: ${result.error.code}`);
    return result.createdIds[0] as ProjectId;
  }

  async function thread(
    projectId: ProjectId,
    binding?: { kind: "new-worktree"; branchName: string },
  ): Promise<ThreadId> {
    const result = client({
      type: "thread.create",
      payload: { projectId, ...(binding ? { binding } : {}) },
    });
    if (result.status !== "accepted") throw new Error(`thread.create: ${result.error.code}`);
    return result.createdIds[0] as ThreadId;
  }

  function send(threadId: ThreadId, text: string) {
    return client({ type: "run.send", payload: { threadId, text, attachmentIds: [] } });
  }

  /** The service-call layer over the current engine, as a connection uses it. */
  function services(
    overrides: {
      hostClis?: Partial<Record<GitHostKind, { file: string; prefix: string[] }>>;
      noHooksDir?: string;
      openEditor?: (file: string, line: number | undefined) => Promise<void>;
      openOnDesktop?: ServicesDeps["openOnDesktop"];
      accountEnv?: AccountEnv;
      providers?: ServicesDeps["providers"];
    } = {},
  ): Services {
    return createServices({
      store,
      engine: current.engine,
      ids,
      instances: {
        get: (id) =>
          id === REPLAY_INSTANCE_ID
            ? {
                available: true,
                enabled: true,
                resume: true,
                steer: true,
                rollback: "conversation",
              }
            : null,
        defaultId: REPLAY_INSTANCE_ID,
      },
      workspace: options.workspace ?? noWorkspace,
      terminals: createTerminalManager({
        ids,
        logger: noopLogger,
        now: () => clock.now(),
        record: () => {},
        forget: () => {},
      }),
      noHooksDir: overrides.noHooksDir ?? "",
      now: () => clock.now(),
      adapterFor: (id) => (id === REPLAY_INSTANCE_ID ? current.adapter : null),
      ...(overrides.hostClis ? { hostClis: overrides.hostClis } : {}),
      ...(overrides.openEditor ? { openEditor: overrides.openEditor } : {}),
      ...(overrides.openOnDesktop ? { openOnDesktop: overrides.openOnDesktop } : {}),
      ...(overrides.accountEnv ? { accountEnv: overrides.accountEnv } : {}),
      ...(overrides.providers ? { providers: overrides.providers } : {}),
    });
  }

  const count = (table: string) =>
    Number(sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get()?.c);

  return {
    sqlite,
    store,
    get engine() {
      return current.engine;
    },
    get runner() {
      return current.runner;
    },
    get sessions() {
      return current.sessions;
    },
    scheduler,
    ids,
    events,
    live,
    submit,
    client,
    settle,
    advance,
    crashAndRestart,
    project,
    thread,
    send,
    count,
    services,
  };
}
