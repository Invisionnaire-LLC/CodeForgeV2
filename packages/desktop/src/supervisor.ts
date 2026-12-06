import { type ChildProcess, spawn } from "node:child_process";

export interface ServerReady {
  url: string;
  /** This computer's device token for the renderer; never in arguments or files (08). */
  token: string;
  dataDir: string;
}

export interface SupervisorOptions {
  /** Electron's own executable, run as Node (ELECTRON_RUN_AS_NODE). */
  execPath: string;
  /** The server entry: the bundled `server.mjs`, or the checkout's `main.ts` in development. */
  entry: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  log(line: string): void;
  onReady(ready: ServerReady): void;
  /** The server stopped unexpectedly; `fatal` once restarts were exhausted. */
  onDown(info: { fatal: boolean; reason: string; restartIn: number | null }): void;
}

export interface Supervisor {
  start(): void;
  /** Graceful stop: close the pipe (the server settles runs and exits), then force after a bound. */
  stop(timeoutMs?: number): Promise<void>;
  restart(): void;
  readonly current: ServerReady | null;
}

const READY = /^CODEFORGE_READY (\{.*\})$/m;
const MAX_CRASHES = 5;
const CRASH_WINDOW_MS = 120_000;

/**
 * The shell spawns the bundled server as a child (11): readiness from one stdout line, restart on
 * crash with capped backoff, repeated crashes surfaced, and a graceful stop that kills only the
 * handle it spawned. The server exits when the pipe closes, so it never outlives the app.
 */
export function createSupervisor(options: SupervisorOptions): Supervisor {
  let child: ChildProcess | null = null;
  let ready: ServerReady | null = null;
  let stopping = false;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  const crashes: number[] = [];

  function launch() {
    restartTimer = null;
    ready = null;
    const proc = spawn(options.execPath, [options.entry, ...options.args], {
      env: { ...options.env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    child = proc;
    let out = "";
    proc.stdout?.setEncoding("utf8");
    proc.stderr?.setEncoding("utf8");
    proc.stdout?.on("data", (chunk: string) => {
      if (ready) return;
      out += chunk;
      const match = out.match(READY);
      if (match?.[1]) {
        ready = JSON.parse(match[1]) as ServerReady;
        options.log(`server ready at ${ready.url}`);
        options.onReady(ready);
      }
    });
    proc.stderr?.on("data", (chunk: string) => options.log(chunk.trimEnd()));
    proc.on("exit", (code, signal) => {
      if (child !== proc) return;
      child = null;
      ready = null;
      if (stopping) return;
      const reason = signal ? `signal ${signal}` : `exit code ${code}`;
      const now = Date.now();
      crashes.push(now);
      while (crashes.length > 0 && now - (crashes[0] ?? now) > CRASH_WINDOW_MS) crashes.shift();
      if (crashes.length >= MAX_CRASHES) {
        options.onDown({ fatal: true, reason, restartIn: null });
        return;
      }
      const restartIn = Math.min(30_000, 1000 * 2 ** (crashes.length - 1));
      options.log(`server stopped (${reason}); restarting in ${restartIn} ms`);
      options.onDown({ fatal: false, reason, restartIn });
      restartTimer = setTimeout(launch, restartIn);
    });
    proc.on("error", (error) => options.log(`server could not start: ${error.message}`));
  }

  return {
    get current() {
      return ready;
    },
    start() {
      stopping = false;
      launch();
    },
    restart() {
      crashes.length = 0;
      if (restartTimer) clearTimeout(restartTimer);
      const old = child;
      stopping = true;
      void (async () => {
        if (old) await stopChild(old, 10_000);
        stopping = false;
        launch();
      })();
    },
    async stop(timeoutMs = 10_000) {
      stopping = true;
      if (restartTimer) clearTimeout(restartTimer);
      if (child) await stopChild(child, timeoutMs);
      child = null;
    },
  };
}

async function stopChild(proc: ChildProcess, timeoutMs: number): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => proc.once("exit", () => resolve()));
  // Closing stdin asks for a graceful shutdown (runs settle as interrupted, sessions close).
  proc.stdin?.end();
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(true), timeoutMs)),
  ]);
  if (timedOut && proc.pid !== undefined) {
    // Only the handle we spawned, and its tree.
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { windowsHide: true });
    } else {
      proc.kill("SIGKILL");
    }
    await exited;
  }
}
