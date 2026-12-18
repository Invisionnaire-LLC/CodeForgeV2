import { readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { homedir, networkInterfaces } from "node:os";
import path from "node:path";
import {
  type InstanceId,
  type NetworkInfo,
  PROTOCOL_VERSION,
  type ProjectId,
  type ServerInfo,
} from "@codeforge/contracts";
import {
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
  type ProviderAdapter,
  type WorkspacePort,
} from "@codeforge/core";
import { type Clock, createIdGenerator, type Logger, type Scheduler } from "@codeforge/shared";
import pkg from "../package.json" with { type: "json" };
import { createAccountEnv } from "./accountEnv.ts";
import { createAccountIcons } from "./accountIcons.ts";
import { createActionRunner } from "./actions.ts";
import { createAgentImages } from "./agentImages.ts";
import { createAgentTools } from "./agentTools.ts";
import { createAttachments } from "./attachments.ts";
import { type Auth, createAuth } from "./auth/auth.ts";
import type { BuildKind } from "./buildInfo.ts";
import { createClaudeDesktopLink, themeMcpCommand } from "./claudeDesktop.ts";
import { claudeInstructions } from "./claudeInstructions.ts";
import { acquireLock } from "./db/lock.ts";
import { openDatabase } from "./db/open.ts";
import { createStore, type Store } from "./db/store.ts";
import { createEditorOpener } from "./editor.ts";
import { openOnDesktop } from "./fileLinks.ts";
import { createMcpIcons } from "./mcp/icons.ts";
import { localMcpFiles, pluginFiles, readLocalMcp } from "./mcp/localServers.ts";
import { type Connection, createConnection } from "./net/connection.ts";
import { createHttpServer } from "./net/http.ts";
import { createPages } from "./pages.ts";
import { createProcessHost } from "./processes.ts";
import {
  builtinInstances,
  createProviderRegistry,
  type DetectedCli,
  detectCli,
  type ProviderKind,
} from "./providers.ts";
import { recover } from "./recovery.ts";
import { createRemoteAccess, type RemoteAccessDeps } from "./remoteAccess.ts";
import { createReplyImages } from "./replyImages.ts";
import { ensureScratchProject } from "./scratch.ts";
import { createServices } from "./services/index.ts";
import { createTerminalManager } from "./services/terminals.ts";
import { createSettings } from "./settings.ts";
import { listSkills, skillsPlugin } from "./skills.ts";
import { createThemeFolder } from "./themeFolder.ts";
import { createThemeFonts, createThemeImages } from "./themeFonts.ts";
import { type ClaudeLimits, createClaudeLimits } from "./usage/claudeLimits.ts";
import { createUsageHistory } from "./usage/history.ts";
import { createPriceSource } from "./usage/prices.ts";
import { createWorkspacePort, replayFiles } from "./workspace/port.ts";

export interface ServerOptions {
  dataDir: string;
  buildKind: BuildKind;
  host: string;
  port: number;
  webDir: string | null;
  extraOrigins: readonly string[];
  clock: Clock;
  scheduler: Scheduler;
  logger: Logger;
  /** Replay pacing; tests make it instant. */
  replay?: {
    startDelayMs?: number;
    chunkDelayMs?: number;
    withAgentProcess?: boolean;
    capabilities?: Partial<ProviderAdapter["capabilities"]>;
  };
  /** Workspace I/O; tests may wrap it. */
  workspace?: WorkspacePort;
  /** Serve HTTPS/WSS with this certificate and key, read from these files (08). */
  tls?: { certPath: string; keyPath: string } | undefined;
  batchWindowMs?: number;
  /** Override CLI detection per kind (tests); a missing kind is detected on the machine. */
  clis?: Partial<Record<ProviderKind, DetectedCli | null>>;
  /** Folder for recorded provider fixtures (CODEFORGE_RECORD_FIXTURES). */
  recordFixturesDir?: string | undefined;
  /** Tailscale CLIs and SSH port to check (tests use stand-ins). */
  remote?: Pick<RemoteAccessDeps, "tailscale" | "ssh">;
  /**
   * Read Claude accounts' usage windows from Anthropic every few minutes (decision 256). The
   * command line turns it on; tests leave it off, so they make no request.
   */
  claudeLimits?: boolean;
  /**
   * Read the MCP servers set up on this machine for Claude Code and the Claude desktop app
   * (decision 280). The command line turns it on; tests leave it off.
   */
  localMcp?: boolean;
  /**
   * Give Claude sessions the skills set up on this machine (decision 343). The command line turns
   * it on; tests leave it off.
   */
  skills?: boolean;
  /**
   * Install the themes other apps put in `<data folder>/themes` (decision 369). The command line
   * turns it on; tests leave it off.
   */
  themeFolder?: boolean;
  /**
   * Give Claude sessions the user's and the project's CLAUDE.md (decision 345). The command line
   * turns it on; tests leave it off.
   */
  claudeInstructions?: boolean;
  /**
   * Fetch the MCP module's logos from the servers' sites (decision 327). The command line turns
   * it on; tests leave it off, so they make no request.
   */
  mcpIcons?: boolean;
  /** Liveness bounds (04); tests shorten them. */
  watchdog?: {
    silenceMs?: number;
    toolSilenceMs?: number;
    stopAckMs?: number;
    checkEveryMs?: number;
  };
}

export interface RunningServer {
  url: string;
  store: Store;
  auth: Auth;
  /** A fresh token for this computer's own device (the desktop shell, local tests). */
  localToken: string;
  close(): Promise<void>;
}

/** Where other devices can reach the server: every non-internal IPv4 address when bound wide. */
function networkInfo(host: string, port: number, tls: boolean): NetworkInfo {
  const scheme = tls ? "https" : "http";
  const loopback = host === "127.0.0.1" || host === "::1" || host === "localhost";
  if (loopback) return { lan: false, addresses: [`${scheme}://127.0.0.1:${port}`], tls };
  const wildcard = host === "0.0.0.0" || host === "::";
  const addresses = wildcard
    ? Object.values(networkInterfaces())
        .flat()
        .filter((a) => a && a.family === "IPv4" && !a.internal)
        .map((a) => `${scheme}://${a?.address}:${port}`)
    : [`${scheme}://${host.includes(":") ? `[${host}]` : host}:${port}`];
  return { lan: true, addresses: [...addresses, `${scheme}://127.0.0.1:${port}`], tls };
}

/** Opens the environment's data, recovers from the last run, and starts listening. */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { clock, scheduler, logger } = options;
  const lock = await acquireLock(path.join(options.dataDir, "server.lock"));
  let db: Awaited<ReturnType<typeof openDatabase>> | null = null;
  // What startup has set going, undone if it fails before listening (a busy port): the
  // database closes, so nothing may still read it, and nothing may keep the process alive.
  const undo: (() => unknown)[] = [];
  try {
    db = await openDatabase({
      file: path.join(options.dataDir, "codeforge.db"),
      buildKind: options.buildKind,
      backupDir: path.join(options.dataDir, "backups"),
      onProgress: (message) => logger.info(message),
    });
    const store = createStore(db.writer, db.reader);
    const settings = createSettings(db.writer);
    const accountEnv = createAccountEnv(db.writer);
    accountEnv.prune(new Set(store.read.instances().map((i) => i.id)));
    const ids = createIdGenerator(clock);
    const processes = createProcessHost({
      store,
      logger: logger.child({ part: "processes" }),
      platform: process.platform,
      now: () => clock.now(),
    });
    undo.push(() => processes.close());
    // Step 0: nothing the last server spawned may outlive it.
    const reaped = await processes.reapSurvivors();

    const detected = async (kind: ProviderKind) =>
      options.clis && kind in options.clis ? (options.clis[kind] ?? null) : detectCli(kind);
    const [claudeCli, codexCli] = await Promise.all([detected("claude"), detected("codex")]);
    const replay = createReplayAdapter({
      scheduler,
      clock,
      ...(options.replay?.startDelayMs === undefined
        ? {}
        : { startDelayMs: options.replay.startDelayMs }),
      ...(options.replay?.chunkDelayMs === undefined
        ? {}
        : { chunkDelayMs: options.replay.chunkDelayMs }),
      ...(options.replay?.withAgentProcess
        ? { spawnAgentProcess: processes.spawnReplayAgent }
        : {}),
      ...(options.replay?.capabilities ? { capabilities: options.replay.capabilities } : {}),
      files: replayFiles,
    });
    const workspace = options.workspace ?? createWorkspacePort();
    const agentImages = createAgentImages({
      db: db.writer,
      dataDir: options.dataDir,
      clock,
      logger: logger.child({ part: "images" }),
    });
    const providers = createProviderRegistry({
      keepImage: agentImages.keep,
      read: store.read,
      replay,
      clis: { claude: claudeCli, codex: codexCli },
      logger,
      env: process.env,
      recordDir: options.recordFixturesDir,
      processes,
      ids,
      appVersion: pkg.version,
      ...(options.localMcp
        ? {
            localMcp: () =>
              readLocalMcp({
                files: localMcpFiles(homedir(), process.platform, process.env.APPDATA),
                plugins: pluginFiles(homedir(), process.platform),
                projects: store.shellSnapshot().projects,
                env: process.env,
                readFile: (file) => {
                  try {
                    return readFileSync(file, "utf8");
                  } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
                    throw error;
                  }
                },
                logger,
              }),
          }
        : {}),
      ...(options.skills
        ? {
            skillsPlugin: () =>
              skillsPlugin(
                path.join(homedir(), ".claude"),
                path.join(options.dataDir, "skills-plugin"),
                logger,
              ),
          }
        : {}),
      ...(options.claudeInstructions
        ? {
            claudeInstructions: (cwd: string, accountDir: string) =>
              claudeInstructions(cwd, accountDir, logger),
          }
        : {}),
      accountEnv,
    });
    undo.push(() => providers.close());
    logger.info("providers", {
      claude: claudeCli ? `${claudeCli.version} at ${claudeCli.path}` : "not found",
      codex: codexCli ? `${codexCli.version} at ${codexCli.path}` : "not found",
    });
    const engine = createEngine({
      db: store,
      clock,
      ids,
      logger: logger.child({ part: "engine" }),
      instances: providers.lookup,
      threadDefaults: () => {
        const values = settings.get();
        return {
          model: values.newThreadModel,
          fallback: values.fallbackModel,
          runtimeMode: values.newThreadRuntimeMode,
          startIn: values.newThreadStartIn,
        };
      },
    });
    providers.attach(engine);
    // First boot: the built-in accounts. Removed ones are never re-added (no instance events yet).
    if (!store.hasInstanceEvents()) {
      engine.submit(ids.next("command"), {
        type: "instance.seed",
        payload: { instances: builtinInstances() },
      });
    }
    providers.refreshHealth();
    const committer = createBatchCommitter({
      engine,
      scheduler,
      ids,
      logger,
      windowMs: options.batchWindowMs ?? 100,
    });
    // CodeForge's own tools for agents (M8), on loopback; sessions opened before it listens
    // (none: jobs start after) or if it cannot listen go without them.
    const pages = createPages({ db: db.writer, dataDir: options.dataDir, clock });
    const themeFonts = createThemeFonts({ dataDir: options.dataDir });
    // Fonts no installed theme uses any more go when the server starts (decision 371).
    await themeFonts
      .prune(new Set(store.read.themes().flatMap((t) => (t.fonts ?? []).map((f) => f.file))))
      .catch(() => {});
    // Images too (decision 375).
    const themeImages = createThemeImages({ dataDir: options.dataDir });
    await themeImages
      .prune(new Set(store.read.themes().flatMap((t) => (t.images ?? []).map((i) => i.file))))
      .catch(() => {});
    const agentTools = createAgentTools({
      engine,
      ids,
      logger: logger.child({ part: "tools" }),
      themes: () => store.read.themes(),
      themeFonts,
      themeImages,
      modules: () => store.read.customModules(),
      module: (id) => store.read.customModule(id),
      pages,
      artifactItems: (threadId) => store.artifactItems(threadId),
      thread: (threadId) => store.read.thread(threadId),
      now: () => clock.now(),
    });
    await agentTools.listen().catch((error) => {
      logger.warn("agent tools unavailable", { error });
    });
    undo.push(() => agentTools.close());
    const themeFolder = createThemeFolder({
      dir: path.join(options.dataDir, "themes"),
      engine,
      ids,
      themes: () => store.read.themes(),
      fonts: themeFonts,
      images: themeImages,
      logger: logger.child({ part: "themes" }),
    });
    if (options.themeFolder) {
      await themeFolder.start().catch((error: unknown) => {
        logger.warn("themes folder unavailable", { error });
      });
      undo.push(() => themeFolder.close());
    }
    const sessions = createSessionManager({
      adapterFor: providers.adapterFor,
      toolServerFor: (threadId) => agentTools.forThread(threadId),
      committer,
      ids,
      now: () => clock.now(),
      logger: logger.child({ part: "sessions" }),
      onSessionExit: (threadId, reason) => {
        const active = engine.read.activeRun(threadId);
        if (!active) return;
        engine.submit(ids.next("command"), {
          type: "run.lost",
          payload: {
            runId: active.id,
            failure: {
              code: "process_lost",
              message: `The agent stopped unexpectedly (${reason}).`,
            },
          },
        });
      },
    });
    const jobDeps = {
      engine,
      sessions,
      ids,
      scheduler,
      workspaceExists: async (dir: string) =>
        (await stat(dir).catch(() => null))?.isDirectory() === true,
    };
    const workspaceDeps = {
      engine,
      sessions,
      ids,
      scheduler,
      workspace,
      adapterFor: providers.adapterFor,
      logger: logger.child({ part: "workspace" }),
      worktreeBaseDir: () => settings.get().worktreeBaseDir,
    };
    const runner = createJobRunner({
      store,
      engine,
      clock,
      scheduler,
      ids,
      logger: logger.child({ part: "jobs" }),
      concurrency: 4,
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
          logger: logger.child({ part: "titles" }),
          adapterFor: providers.adapterFor,
          enabled: () => settings.get().titleGeneration,
        }),
      },
    });

    const recovered = recover(store, engine, ids);
    await ensureScratchProject({
      dataDir: options.dataDir,
      read: store.read,
      engine,
      ids,
      platform: process.platform,
    });
    if (reaped + recovered.pending + recovered.retired + recovered.runs > 0) {
      logger.info("recovered", { reaped, ...recovered });
    }

    let shuttingDown = false;
    let claudeLimits: ClaudeLimits | null = null;
    const terminals = createTerminalManager({
      ids,
      logger: logger.child({ part: "terminals" }),
      now: () => clock.now(),
      record: (pid, at) => store.recordProcess(pid, at, "terminal"),
      // A shell can report its exit after shutdown closed the database: nothing left to forget.
      forget: (pid, at) => {
        if (!shuttingDown) store.forgetProcess(pid, at);
      },
    });
    const actions = createActionRunner({
      store,
      terminals,
      logger: logger.child({ part: "actions" }),
    });
    const attachments = createAttachments({
      db: db.writer,
      dataDir: options.dataDir,
      clock,
      ids,
      logger: logger.child({ part: "attachments" }),
    });
    const replyImages = createReplyImages({ clock });
    const accountIcons = createAccountIcons({ dataDir: options.dataDir });
    // Images no account wears any more go when the server starts (decision 251).
    await accountIcons
      .prune(
        new Set(
          store.read.instances().flatMap((i) => (i.mark?.kind === "image" ? [i.mark.file] : [])),
        ),
      )
      .catch(() => {});
    const auth = createAuth({ db: db.writer, clock, ids, logger: logger.child({ part: "auth" }) });
    const localToken = auth.rotateLocalToken();
    let listenPort = options.port;
    const loopbackHost = ["127.0.0.1", "::1", "localhost"].includes(options.host);
    const remote = createRemoteAccess({
      port: () => listenPort,
      loopback: loopbackHost,
      tls: options.tls !== undefined,
      ...(options.remote ?? {}),
    });
    const services = createServices({
      ...(options.themeFolder
        ? {
            themes: createClaudeDesktopLink({
              place: { platform: process.platform, homeDir: homedir(), env: process.env },
              folder: themeFolder.dir,
              mcp: themeMcpCommand(options.dataDir, {
                execPath: process.execPath,
                entry: path.resolve(process.argv[1] ?? ""),
                electron: Boolean(process.versions.electron),
              }),
            }),
          }
        : {}),
      auth,
      attachments,
      agentImages,
      replyImages,
      pages,
      network: () => networkInfo(options.host, listenPort, options.tls !== undefined),
      remote,
      store,
      engine,
      ids,
      instances: providers.lookup,
      workspace,
      terminals,
      noHooksDir: path.join(options.dataDir, "no-hooks"),
      now: () => clock.now(),
      providers,
      accountEnv,
      settings,
      actions,
      openEditor: createEditorOpener(process.env),
      openOnDesktop,
      adapterFor: providers.adapterFor,
      ...(options.skills ? { skills: () => listSkills(path.join(homedir(), ".claude")) } : {}),
      usage: {
        history: createUsageHistory(path.join(options.dataDir, "usage-cache")),
        prices: createPriceSource({
          file: path.join(options.dataDir, "model-prices.json"),
          now: () => clock.now(),
          onError: (error) => logger.warn("model prices not fetched", { error }),
        }),
        home: (kind, homeDir) => homeDir ?? path.join(homedir(), `.${kind}`),
      },
      ...(options.mcpIcons
        ? {
            mcpIcons: {
              ...createMcpIcons({
                dir: path.join(options.dataDir, "mcp-icons"),
                now: () => clock.now(),
                logger: logger.child({ part: "mcp-icons" }),
              }),
              hosts: (threadId) => providers.localMcpHosts(threadId),
            },
          }
        : {}),
      logger: logger.child({ part: "services" }),
    });
    const checkAccount = (id: InstanceId) => void providers.checkAuth(id);
    const cleanups = new Set<Promise<void>>();
    const removeProjectCheckpoints = async (root: string, projectId: ProjectId) => {
      for (const threadId of store.projectThreadsWithCheckpoints(projectId)) {
        await workspace.deleteCheckpointRefs(root, threadId).catch((error: unknown) => {
          logger.warn("could not remove checkpoints of a removed project", { threadId, error });
        });
      }
    };
    engine.onEvents((events) => {
      for (const e of events) {
        // A deleted or cleared thread's terminals end with it.
        if ((e.type === "thread.deleted" || e.type === "thread.archived") && e.threadId) {
          terminals.killThread(e.threadId);
        }
        // A connector switched off or on reaches the account's open sessions (decision 272).
        if (e.type === "instance.connectorsOffChanged") {
          const { instanceId } = e.payload as { instanceId: InstanceId };
          providers.connectorsChanged(instanceId).catch((error: unknown) => {
            logger.warn("connectors not switched", {
              error: error instanceof Error ? error.message : String(error),
            });
          });
        }
        // A local MCP server switched on or off reaches the account's open sessions (280).
        if (e.type === "instance.localMcpOnChanged") {
          const { instanceId } = e.payload as { instanceId: InstanceId };
          providers.localMcpChanged(instanceId).catch((error: unknown) => {
            logger.warn("local MCP servers not switched", {
              error: error instanceof Error ? error.message : String(error),
            });
          });
        }
        // Project actions that run on their own (07): setup once a worktree is ready, and the
        // on-settle ones when a run ends. They never block the agent.
        if (e.type === "thread.worktreeUpdated" && e.threadId) {
          const { worktree } = e.payload as { worktree: { state: string } | null };
          if (worktree?.state === "ready") actions.worktreeReady(e.threadId);
        }
        if (
          (e.type === "run.completed" || e.type === "run.failed" || e.type === "run.interrupted") &&
          e.threadId &&
          !shuttingDown
        ) {
          actions.runSettled(e.threadId);
          // The turn spent some of the account's limits: read the new shares.
          claudeLimits?.check();
        }
        // A removed project's checkpoints go with it; git's own gc reclaims the objects (07).
        if (e.type === "project.removed" && e.projectId) {
          const project = store.read.project(e.projectId);
          if (project) {
            const removal = removeProjectCheckpoints(project.rootPath, e.projectId);
            cleanups.add(removal);
            void removal.finally(() => cleanups.delete(removal));
          }
        }
        // A thread that moved account leaves its old session behind.
        if (e.type === "thread.instanceChanged" && e.threadId) {
          const moved = e.payload as { instanceId: InstanceId };
          for (const instance of store.read.instances()) {
            if (instance.id !== moved.instanceId) void sessions.terminate(instance.id, e.threadId);
          }
        }
        // A removed account's variables go with it, secrets included (decision 292).
        if (e.type === "instance.removed") {
          accountEnv.prune(new Set(store.read.instances().map((i) => i.id)));
        }
        // A new or changed account: what can it run, and is it signed in?
        if (e.type === "instance.added" || e.type === "instance.updated") {
          const p = e.payload as { instance?: { id: InstanceId }; instanceId?: InstanceId };
          const id = p.instance?.id ?? p.instanceId;
          if (id) {
            providers.refreshHealth();
            checkAccount(id);
          }
        }
      }
    });

    const serverInfo: ServerInfo = {
      appVersion: pkg.version,
      protocolVersion: PROTOCOL_VERSION,
      platform: process.platform,
      buildKind: options.buildKind,
    };
    const http = createHttpServer({
      serverInfo,
      logger: logger.child({ part: "http" }),
      webDir: options.webDir,
      extraOrigins: options.extraOrigins,
      forwardedOrigins: remote.serveOrigins,
      auth,
      attachments,
      accountIcons,
      themeFonts,
      themeImages,
      agentImages,
      replyImages,
      pages,
      tls: options.tls
        ? { cert: readFileSync(options.tls.certPath), key: readFileSync(options.tls.keyPath) }
        : undefined,
      history: ({ threadId, beforeOrdinal, limit }) =>
        store.read.thread(threadId) ? store.historyPage(threadId, beforeOrdinal, limit) : null,
      onConnection: (socket, device) => {
        const connection = createConnection(socket, {
          device,
          auth,
          engine,
          store,
          serverInfo,
          services,
          clock,
          scheduler,
          logger: logger.child({ part: "ws" }),
          platform: process.platform,
        });
        connections.add(connection);
        return {
          receive: connection.receive,
          closed() {
            connections.delete(connection);
            connection.closed();
          },
        };
      },
    });
    // Revoking a device ends its sockets at once (S51); a revocation made elsewhere (the CLI)
    // is caught by a sweep within a few seconds.
    const connections = new Set<Connection>();
    auth.onRevoked((deviceId) => {
      for (const c of connections) if (c.deviceId === deviceId) c.revoke();
    });
    // Attachments no message uses, and pages and images no item shows, go after a day (08).
    void attachments.sweep().catch(() => {});
    void agentImages.sweep().catch(() => {});
    void pages.sweep().catch(() => {});
    let cancelAttachmentSweep = scheduler.setTimeout(function sweepAttachments() {
      void attachments.sweep().catch(() => {});
      void agentImages.sweep().catch(() => {});
      void pages.sweep().catch(() => {});
      cancelAttachmentSweep = scheduler.setTimeout(sweepAttachments, 60 * 60_000);
    }, 60 * 60_000);
    // Provider processes idle past the setting close; the conversation resumes on the next turn.
    let cancelIdleSweep = scheduler.setTimeout(function sweepIdle() {
      void sessions
        .closeIdle(
          settings.get().sessionIdleTimeoutMinutes * 60_000,
          (threadId) =>
            engine.read.activeRun(threadId) !== null ||
            engine.read.nextQueuedRun(threadId) !== null,
        )
        .catch(() => {});
      cancelIdleSweep = scheduler.setTimeout(sweepIdle, 60_000);
    }, 60_000);
    let cancelSweep = scheduler.setTimeout(function sweep() {
      for (const c of connections) if (!auth.refresh(c.deviceId)) c.revoke();
      cancelSweep = scheduler.setTimeout(sweep, 5000);
    }, 5000);
    undo.push(
      () => cancelSweep(),
      () => cancelIdleSweep(),
      () => cancelAttachmentSweep(),
    );
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen(options.port, options.host, () => resolve());
    });
    // Passive sign-in checks (and Codex's model list), off the startup path (05 rule 4).
    for (const instance of store.read.instances()) {
      if (instance.kind !== "replay" && instance.available) checkAccount(instance.id);
    }
    // Continuations start only once the server is ready (04).
    engine.onJobsQueued(() => runner.kick());
    runner.kick();
    const watchdog = createWatchdog({ engine, scheduler, clock, ids, ...options.watchdog });
    claudeLimits = options.claudeLimits
      ? createClaudeLimits({
          instances: () => store.read.instances(),
          report: (instanceId, limits) =>
            engine.submit(ids.next("command"), {
              type: "instance.limits",
              payload: { instanceId, limits },
            }),
          now: () => clock.now(),
          scheduler,
          readCodex: (instance) => providers.readLimits(instance.id),
          onError: (error) => logger.debug("usage windows not read", { error }),
        })
      : null;
    const { port } = http.address() as AddressInfo;
    listenPort = port;
    // A page opened through Tailscale Serve must be able to connect right after a restart.
    void remote.serveUrl().catch(() => {});
    const host = options.host.includes(":") ? `[${options.host}]` : options.host;
    const opened = db;

    return {
      url: `${options.tls ? "https" : "http"}://${host}:${port}`,
      store,
      auth,
      localToken,
      async close() {
        shuttingDown = true;
        cancelSweep();
        cancelIdleSweep();
        cancelAttachmentSweep();
        await Promise.allSettled([...cleanups]);
        watchdog.stop();
        claudeLimits?.stop();
        http.closeAllConnections();
        await new Promise<void>((resolve) => http.close(() => resolve()));
        // Graceful shutdown settles live runs as interrupted (11), then ends their sessions.
        for (const run of store.unsettledStartedRuns()) {
          engine.submit(ids.next("command"), {
            type: "run.abandon",
            payload: { runId: run.id, reason: "shutdown" },
          });
        }
        await runner.stop();
        await sessions.closeAll();
        await agentTools.close();
        await themeFolder.close();
        await terminals.closeAll();
        committer.flushAll();
        providers.close();
        processes.close();
        opened.close();
        await lock.release();
      },
    };
  } catch (error) {
    for (const step of undo.reverse())
      await Promise.resolve()
        .then(step)
        .catch(() => {});
    db?.close();
    await lock.release();
    throw error;
  }
}
