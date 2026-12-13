import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  InstanceView,
  TerminalExecResult,
  TerminalId,
  TerminalView,
  ThreadId,
} from "@codeforge/contracts";
import type { IdGenerator, Logger } from "@codeforge/shared";
import type { IPty } from "@lydell/node-pty";
import { threadShellEnvironment } from "../providers.ts";
import { ServiceError } from "./errors.ts";
import { execCommand } from "./exec.ts";

type PtyModule = typeof import("@lydell/node-pty");

/**
 * Loaded on first use: only the server child ever loads the native module (spike notes). The
 * installed app ships the target's platform package next to the server bundle as `pty/`.
 */
let ptyModule: PtyModule | null = null;
function pty(): PtyModule {
  if (!ptyModule) {
    const require = createRequire(import.meta.url);
    const bundled = path.join(import.meta.dirname, "pty", "lib", "index.js");
    ptyModule = (existsSync(bundled) ? require(bundled) : require("@lydell/node-pty")) as PtyModule;
  }
  return ptyModule;
}

export interface TerminalManagerDeps {
  ids: IdGenerator;
  logger: Logger;
  now(): number;
  /** Records the shell durably so a later boot can reap it after a crash (04). */
  record(pid: number, spawnedAt: number): void;
  forget(pid: number, spawnedAt: number): void;
  /** Scrollback kept per terminal for reconnecting clients. */
  scrollbackChars?: number;
  /** The shell; the platform default when absent. */
  shell?: { file: string; args: string[] };
  env?: NodeJS.ProcessEnv;
}

interface Listener {
  data(chunk: string): void;
  exit(code: number | null): void;
}

interface Terminal {
  id: TerminalId;
  threadId: ThreadId | null;
  title: string;
  pty: IPty;
  spawnedAt: number;
  running: boolean;
  exitCode: number | null;
  /** Closed by the user (`kill`), not ended by itself. */
  killed: boolean;
  /** Bounded ring of output chunks; the oldest drop first. */
  chunks: string[];
  size: number;
  listeners: Set<Listener>;
  /** Output waiting to be sent: coalesced into one message per short window. */
  pending: string;
  flushTimer: ReturnType<typeof setTimeout> | null;
}

export interface TerminalManager {
  open(input: {
    threadId: ThreadId | null;
    cwd: string;
    cols: number;
    rows: number;
    title?: string | undefined;
    /** Replaces the server's environment (an account's setup terminal). */
    env?: Record<string, string | undefined>;
    /** The thread's account, whose config folder the shell gets (decision 266). */
    account?: Pick<InstanceView, "kind" | "homeDir"> | null;
    /** Typed at the prompt but not run: the user reviews it and presses Enter (05). */
    typed?: string;
    /** Run as the shell's command, so the terminal ends when it does (decision 308). */
    run?: string;
    /** `output` is the scrollback; `killed` when the user closed the terminal first. */
    onExit?: (exitCode: number | null, end: { output: string; killed: boolean }) => void;
  }): TerminalView;
  /** Runs one command for a custom module and waits for it, without a terminal (decision 323). */
  exec(input: {
    cwd: string;
    command: string;
    timeoutMs: number;
    account: Pick<InstanceView, "kind" | "homeDir"> | null;
  }): Promise<TerminalExecResult>;
  input(id: TerminalId, data: string): void;
  resize(id: TerminalId, cols: number, rows: number): void;
  rename(id: TerminalId, title: string): TerminalView;
  kill(id: TerminalId): void;
  list(threadId: ThreadId): TerminalView[];
  /** The scrollback now, and live output after it. */
  subscribe(
    id: TerminalId,
    listener: Listener,
  ): { scrollback: string; view: TerminalView; off(): void };
  killThread(threadId: ThreadId): void;
  closeAll(): Promise<void>;
}

function defaultShell(platform: NodeJS.Platform = process.platform): {
  file: string;
  args: string[];
} {
  if (platform === "win32") return { file: "powershell.exe", args: ["-NoLogo"] };
  return { file: process.env.SHELL || "/bin/bash", args: ["-l"] };
}

/**
 * The shell running one command and ending with it: PowerShell's `-Command`, or `-i -c` elsewhere,
 * interactive so it reads `.zshrc` or `.bashrc`, where most people's PATH is set.
 */
function commandShell(
  shell: { file: string; args: string[] },
  command: string,
): { file: string; args: string[] } {
  const powershell = /(^|[\\/])(powershell|pwsh)(\.exe)?$/i.test(shell.file);
  const run = powershell ? ["-Command", command] : ["-i", "-c", command];
  return { file: shell.file, args: [...shell.args, ...run] };
}

/**
 * Real PTYs on the server (07). Each terminal belongs to a thread, keeps bounded scrollback so a
 * reconnecting client restores the view, and is killed with the server: only shells the server
 * spawned are ever killed.
 */
export function createTerminalManager(deps: TerminalManagerDeps): TerminalManager {
  const terminals = new Map<TerminalId, Terminal>();
  const maxChars = deps.scrollbackChars ?? 256 * 1024;
  let counter = 0;

  const view = (t: Terminal): TerminalView => ({
    id: t.id,
    threadId: t.threadId,
    title: t.title,
    running: t.running,
    exitCode: t.exitCode,
  });

  const get = (id: TerminalId): Terminal => {
    const t = terminals.get(id);
    if (!t) throw new ServiceError("not_found", "That terminal is gone.");
    return t;
  };

  const flush = (t: Terminal) => {
    t.flushTimer = null;
    if (!t.pending) return;
    const data = t.pending;
    t.pending = "";
    for (const l of t.listeners) l.data(data);
  };

  return {
    exec({ cwd, command, timeoutMs, account }) {
      return execCommand({
        shell: commandShell(deps.shell ?? defaultShell(), command),
        cwd,
        env: {
          ...threadShellEnvironment(deps.env ?? process.env, account),
          TERM_PROGRAM: "CodeForge",
        },
        timeoutMs,
        record: (pid) => {
          const at = deps.now();
          deps.record(pid, at);
          return () => deps.forget(pid, at);
        },
      });
    },

    open({ threadId, cwd, cols, rows, title, env, account, typed, run, onExit }) {
      const base = deps.shell ?? defaultShell();
      const shell = run === undefined ? base : commandShell(base, run);
      const process_ = pty().spawn(shell.file, shell.args, {
        name: "xterm-256color",
        cols,
        rows,
        cwd,
        env: {
          ...(account === undefined
            ? (env ?? deps.env ?? process.env)
            : threadShellEnvironment(env ?? deps.env ?? process.env, account)),
          TERM_PROGRAM: "CodeForge",
        } as Record<string, string>,
      });
      const spawnedAt = deps.now();
      deps.record(process_.pid, spawnedAt);
      counter += 1;
      const t: Terminal = {
        id: deps.ids.next("terminal"),
        threadId,
        title: title ?? `Terminal ${counter}`,
        pty: process_,
        spawnedAt,
        running: true,
        exitCode: null,
        killed: false,
        chunks: [],
        size: 0,
        listeners: new Set(),
        pending: "",
        flushTimer: null,
      };
      process_.onData((data) => {
        t.chunks.push(data);
        t.size += data.length;
        while (t.size > maxChars && t.chunks.length > 1) {
          t.size -= t.chunks.shift()?.length ?? 0;
        }
        t.pending += data;
        t.flushTimer ??= setTimeout(() => flush(t), 12);
      });
      process_.onExit(({ exitCode }) => {
        if (t.flushTimer) clearTimeout(t.flushTimer);
        flush(t);
        t.running = false;
        t.exitCode = exitCode;
        deps.forget(process_.pid, spawnedAt);
        for (const l of t.listeners) l.exit(exitCode);
        onExit?.(exitCode, { output: t.chunks.join(""), killed: t.killed });
      });
      if (typed) {
        // After the shell's first prompt, so the text is not lost to its startup.
        let sent = false;
        const type = () => {
          if (sent || !t.running) return;
          sent = true;
          process_.write(typed);
        };
        const first = process_.onData(() => {
          first.dispose();
          setTimeout(type, 400);
        });
        setTimeout(type, 4000);
      }
      terminals.set(t.id, t);
      deps.logger.info("terminal opened", { terminalId: t.id, threadId, pid: process_.pid });
      return view(t);
    },
    input(id, data) {
      const t = get(id);
      if (t.running) t.pty.write(data);
    },
    resize(id, cols, rows) {
      const t = get(id);
      if (t.running) t.pty.resize(cols, rows);
    },
    rename(id, title) {
      const t = get(id);
      t.title = title;
      return view(t);
    },
    kill(id) {
      const t = get(id);
      terminals.delete(id);
      t.killed = true;
      if (t.running) t.pty.kill();
      for (const l of t.listeners) l.exit(t.exitCode);
      t.listeners.clear();
    },
    list(threadId) {
      return [...terminals.values()].filter((t) => t.threadId === threadId).map(view);
    },
    subscribe(id, listener) {
      const t = get(id);
      // Pending output is already in the scrollback: the listener starts after it.
      if (t.flushTimer) {
        clearTimeout(t.flushTimer);
        flush(t);
      }
      t.listeners.add(listener);
      return {
        scrollback: t.chunks.join(""),
        view: view(t),
        off: () => t.listeners.delete(listener),
      };
    },
    killThread(threadId) {
      for (const t of [...terminals.values()]) {
        if (t.threadId === threadId) this.kill(t.id);
      }
    },
    async closeAll() {
      for (const t of [...terminals.values()]) {
        terminals.delete(t.id);
        t.killed = true;
        if (t.running) t.pty.kill();
      }
    },
  };
}
