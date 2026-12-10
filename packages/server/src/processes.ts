import { type ChildProcess, execFile, spawn } from "node:child_process";
import type { AgentProcess } from "@codeforge/core";
import type { Logger } from "@codeforge/shared";
import type { Store } from "./db/store.ts";

interface SpawnRequest {
  command: string;
  args: string[];
  cwd?: string | undefined;
  env: Record<string, string | undefined>;
  signal?: AbortSignal | undefined;
  kind: string;
}

export interface ProcessHost {
  /** Spawns and records the process durably, so a later boot can reap it if the server dies. */
  spawn(request: SpawnRequest): ChildProcess;
  /** Kills the process and everything it started. Only ever called for processes we spawned. */
  killTree(pid: number): Promise<void>;
  /** Boot: kill recorded processes that outlived the last server, then forget all records. */
  reapSurvivors(): Promise<number>;
  /** A replay agent backed by a real process (tests and crash drills). */
  spawnReplayAgent(): AgentProcess;
  /**
   * The store is closing: a process that exits later stays recorded, and the next boot's
   * `reapSurvivors` forgets it (decision 274).
   */
  close(): void;
}

function run(file: string, args: string[], timeoutMs = 15_000): Promise<string> {
  return new Promise((resolve) => {
    execFile(file, args, { timeout: timeoutMs, windowsHide: true }, (_error, stdout) =>
      resolve(stdout?.toString() ?? ""),
    );
  });
}

/** Start times of live processes, by pid. Missing pids are not running. */
async function startTimes(pids: number[], platform: NodeJS.Platform): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (pids.length === 0) return out;
  if (platform === "win32") {
    const script = `Get-Process -Id ${pids.join(",")} -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1}' -f $_.Id, $_.StartTime.ToUniversalTime().ToString('o') }`;
    const text = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script]);
    for (const line of text.split(/\r?\n/)) {
      const [pid, iso] = line.trim().split(" ");
      const at = Date.parse(iso ?? "");
      if (pid && Number.isFinite(at)) out.set(Number(pid), at);
    }
    return out;
  }
  for (const pid of pids) {
    const text = await run("ps", ["-o", "lstart=", "-p", String(pid)]);
    const at = Date.parse(text.trim());
    if (Number.isFinite(at)) out.set(pid, at);
  }
  return out;
}

/** A recorded pid is ours only if its start time matches when we spawned it (pids get reused). */
const SAME_PROCESS_WINDOW_MS = 10_000;

/** Tags agent processes (and their children) on the command line, so tests can count leftovers. */
const REPLAY_AGENT_SCRIPT = [
  "const { spawn } = require('node:child_process');",
  "const tag = process.argv[1] ?? '';",
  // A grandchild, so tree kill and orphan checks have something to find.
  "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', tag], { stdio: 'ignore', windowsHide: true });",
  // Like a real agent CLI: when the server goes away (stdin closes), take your children with you.
  "process.stdin.on('end', () => { child.kill(); process.exit(0); });",
  "process.stdin.resume();",
  "setInterval(() => {}, 1000);",
].join(" ");

export function createProcessHost(deps: {
  store: Store;
  logger: Logger;
  platform: NodeJS.Platform;
  now: () => number;
}): ProcessHost {
  const { store, logger, platform } = deps;
  let closed = false;

  async function killTree(pid: number): Promise<void> {
    if (platform === "win32") {
      await run("taskkill", ["/PID", String(pid), "/T", "/F"]);
      return;
    }
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }

  function spawnRecorded(request: SpawnRequest): ChildProcess {
    const child = spawn(request.command, request.args, {
      cwd: request.cwd,
      env: request.env,
      ...(request.signal ? { signal: request.signal } : {}),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      // Its own process group on POSIX, so the whole tree can be killed together.
      detached: platform !== "win32",
    });
    const spawnedAt = deps.now();
    const pid = child.pid;
    if (pid !== undefined) {
      store.recordProcess(pid, spawnedAt, request.kind);
      child.once("exit", () => {
        if (!closed) store.forgetProcess(pid, spawnedAt);
      });
    }
    child.on("error", (error) => logger.warn("child process error", { kind: request.kind, error }));
    return child;
  }

  return {
    close() {
      closed = true;
    },
    spawn: spawnRecorded,
    killTree,
    async reapSurvivors() {
      const recorded = store.recordedProcesses();
      if (recorded.length === 0) return 0;
      const alive = await startTimes(
        recorded.map((r) => r.pid),
        platform,
      );
      let reaped = 0;
      for (const record of recorded) {
        const started = alive.get(record.pid);
        if (started === undefined) continue;
        if (Math.abs(started - record.spawnedAt) > SAME_PROCESS_WINDOW_MS) continue;
        logger.warn("reaping a process left by the previous server", {
          pid: record.pid,
          kind: record.kind,
        });
        await killTree(record.pid);
        reaped += 1;
      }
      store.clearProcesses();
      return reaped;
    },
    spawnReplayAgent() {
      const child = spawnRecorded({
        command: process.execPath,
        args: [
          "-e",
          REPLAY_AGENT_SCRIPT,
          process.env.CODEFORGE_REPLAY_TAG ?? "codeforge-replay-agent",
        ],
        env: process.env,
        kind: "replay-agent",
      });
      const listeners: ((reason: string) => void)[] = [];
      child.once("exit", (code, signal) => {
        for (const listener of listeners) listener(signal ?? `code ${code}`);
      });
      return {
        pid: child.pid ?? -1,
        kill: () => (child.pid ? killTree(child.pid) : Promise.resolve()),
        onExit: (listener) => listeners.push(listener),
      };
    },
  };
}
