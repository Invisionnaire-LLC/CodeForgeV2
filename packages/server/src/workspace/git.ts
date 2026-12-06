import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { statSync } from "node:fs";
import type { ErrorCode } from "@codeforge/contracts";

/** A failed git call, with a stable code and git's own message for the log. */
export class GitError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: number | null;
  readonly stderr: string;
  constructor(code: ErrorCode, message: string, exitCode: number | null = null, stderr = "") {
    super(message);
    this.name = "GitError";
    this.code = code;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}

export interface GitCallOptions {
  cwd: string;
  /** Extra environment (for example GIT_INDEX_FILE for a temporary index). */
  env?: Record<string, string>;
  /** Written to stdin, then stdin is closed. */
  input?: string;
  timeoutMs?: number;
  /** Output beyond this many bytes is dropped and `truncated` is set. */
  maxOutputBytes?: number;
  /** Exit codes that are answers, not failures (for example 1 from `diff --quiet`). */
  okCodes?: readonly number[];
  /** Read-only calls skip optional locks so they never contend with the user's git. */
  readOnly?: boolean;
  /** Raw bytes instead of UTF-8 text. */
  binary?: boolean;
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
}

/** Applied to every call: long Windows paths, raw (unquoted) path output, no pagers or prompts. */
const BASE_ARGS = ["-c", "core.longpaths=true", "-c", "core.quotepath=false", "--no-pager"];

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_OUTPUT = 16 * 1024 * 1024;

/**
 * Runs the system git with an argument array (never a shell string), a timeout, an output cap and
 * no interactive prompts (07).
 */
export function git(args: readonly string[], options: GitCallOptions): Promise<GitResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutput = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
  const okCodes = options.okCodes ?? [0];
  return new Promise((resolve, reject) => {
    let child: ChildProcessWithoutNullStreams;
    try {
      child = spawn("git", [...BASE_ARGS, ...args], {
        cwd: options.cwd,
        windowsHide: true,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GCM_INTERACTIVE: "never",
          GIT_PAGER: "cat",
          ...(options.readOnly ? { GIT_OPTIONAL_LOCKS: "0" } : {}),
          ...options.env,
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (error) {
      // Node reports only some spawn failures through the "error" event (ENOENT among them) and
      // throws the rest from spawn itself: ENOTDIR, which Linux and macOS give for a file in the
      // folder's place, is one it throws.
      reject(spawnFailure(error as NodeJS.ErrnoException, options.cwd));
      return;
    }
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    let outBytes = 0;
    let errBytes = 0;
    let truncated = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout.on("data", (chunk: Buffer) => {
      if (outBytes >= maxOutput) {
        truncated = true;
        return;
      }
      const room = maxOutput - outBytes;
      if (chunk.length > room) {
        truncated = true;
        out.push(chunk.subarray(0, room));
        outBytes = maxOutput;
      } else {
        out.push(chunk);
        outBytes += chunk.length;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      if (errBytes < 64 * 1024) {
        err.push(chunk);
        errBytes += chunk.length;
      }
    });
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(spawnFailure(error, options.cwd));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const stdout = options.binary
        ? Buffer.concat(out).toString("latin1")
        : Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8").trim();
      if (timedOut) {
        reject(
          new GitError(
            "git_failed",
            `git ${args[0]} timed out after ${timeoutMs} ms.`,
            null,
            stderr,
          ),
        );
        return;
      }
      if (code === null || !okCodes.includes(code)) {
        reject(
          new GitError(
            classify(stderr),
            firstLine(stderr) || `git ${args[0]} failed (exit ${code}).`,
            code,
            stderr,
          ),
        );
        return;
      }
      resolve({ code, stdout, stderr, truncated });
    });
    child.stdin.on("error", () => {
      // The process may exit before reading all input; the exit code reports the failure.
    });
    if (options.input !== undefined) child.stdin.end(options.input);
    else child.stdin.end();
  });
}

/**
 * Why git did not start. A missing working folder fails the spawn with ENOENT, the same code as
 * a missing git, so the folder is checked before git is blamed. A file in the folder's place is
 * ENOENT on Windows and ENOTDIR elsewhere.
 */
function spawnFailure(error: NodeJS.ErrnoException, cwd: string): GitError {
  if (error.code !== "ENOENT" && error.code !== "ENOTDIR") {
    return new GitError("git_failed", error.message);
  }
  if (!isFolder(cwd)) {
    return new GitError("workspace_missing", `The project folder is missing: ${cwd}`);
  }
  if (error.code === "ENOTDIR") return new GitError("git_failed", error.message);
  return new GitError("git_unavailable", "Git is not installed or not on the PATH.");
}

function isFolder(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function classify(stderr: string): ErrorCode {
  if (/not a git repository/i.test(stderr)) return "not_a_git_repo";
  return "git_failed";
}

function firstLine(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.replace(/^(fatal|error):\s*/i, "") ?? ""
  );
}

/** Splits NUL-separated git output, dropping the trailing empty entry. */
export function splitNul(text: string): string[] {
  const parts = text.split("\0");
  if (parts.at(-1) === "") parts.pop();
  return parts;
}

/** A pathspec that git takes literally: names starting with ":" or holding "*" stay plain names. */
export const literal = (path: string): string => `:(literal)${path}`;
