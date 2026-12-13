import { spawn } from "node:child_process";
import type { TerminalExecResult } from "@codeforge/contracts";

/** Output a module's command may print per stream before the rest is dropped (decision 323). */
export const EXEC_OUTPUT_LIMIT = 1024 * 1024;

/**
 * Runs one command for a custom module and waits for it (decision 323): the shell a terminal
 * would use, in the thread's folder, with stdout and stderr kept apart and capped. Past the
 * timeout the whole process group is killed. Recorded like a terminal's shell, so a server that
 * dies mid-command reaps it on its next boot.
 */
export function execCommand(input: {
  shell: { file: string; args: string[] };
  cwd: string;
  env: Record<string, string | undefined>;
  timeoutMs: number;
  record(pid: number): () => void;
}): Promise<TerminalExecResult> {
  return new Promise((resolve, reject) => {
    const posix = process.platform !== "win32";
    const child = spawn(input.shell.file, input.shell.args, {
      cwd: input.cwd,
      env: input.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      detached: posix,
    });
    const forget = child.pid === undefined ? () => {} : input.record(child.pid);
    let truncated = false;
    let timedOut = false;
    const keep = () => {
      const chunks: Buffer[] = [];
      let size = 0;
      return {
        add(chunk: Buffer) {
          if (size >= EXEC_OUTPUT_LIMIT) {
            truncated = true;
            return;
          }
          const room = EXEC_OUTPUT_LIMIT - size;
          if (chunk.length > room) truncated = true;
          const part = chunk.length > room ? chunk.subarray(0, room) : chunk;
          chunks.push(part);
          size += part.length;
        },
        text: () => Buffer.concat(chunks).toString("utf8"),
      };
    };
    const out = keep();
    const err = keep();
    child.stdout?.on("data", (c: Buffer) => out.add(c));
    child.stderr?.on("data", (c: Buffer) => err.add(c));
    const kill = () => {
      try {
        if (posix && child.pid !== undefined) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, input.timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      forget();
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      forget();
      resolve({
        exitCode: timedOut ? null : code,
        stdout: out.text(),
        stderr: err.text(),
        timedOut,
        truncated,
      });
    });
  });
}
