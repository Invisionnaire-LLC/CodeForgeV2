import { spawn } from "node:child_process";
import { ServiceError } from "./services/errors.ts";

/** GUI editors that open `file:line` with `-g`, tried in order when nothing is configured. */
const KNOWN = ["code", "cursor", "codium", "windsurf"];

function locate(command: string): Promise<string | null> {
  return new Promise((resolve) => {
    const finder = process.platform === "win32" ? "where.exe" : "which";
    const child = spawn(finder, [command], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
    });
    child.on("error", () => resolve(null));
    child.on("close", (code) => {
      const lines = out
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      // On Windows the `.cmd` launcher is the one to run.
      const pick = lines.find((l) => /\.(cmd|exe)$/i.test(l)) ?? lines[0];
      resolve(code === 0 && pick ? pick : null);
    });
  });
}

/**
 * Opens a file in an editor on this machine (10, "reveal in editor"): `CODEFORGE_EDITOR` when set
 * (the file and `+line` are appended), else the first known GUI editor on the PATH.
 */
export function createEditorOpener(env: NodeJS.ProcessEnv) {
  return async (file: string, line: number | undefined): Promise<void> => {
    const configured = env.CODEFORGE_EDITOR?.trim();
    let command: string | null = null;
    let args: string[];
    if (configured) {
      command = configured;
      args = line ? [`+${line}`, file] : [file];
    } else {
      for (const name of KNOWN) {
        command = await locate(name);
        if (command) break;
      }
      args = ["-g", line ? `${file}:${line}` : file];
    }
    if (!command) {
      throw new ServiceError(
        "editor_not_found",
        "No editor was found. Install VS Code or set CODEFORGE_EDITOR on the server.",
      );
    }
    const shell = process.platform === "win32" && /\.(cmd|bat)$/i.test(command);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        shell ? `"${command}"` : command,
        args.map((a) => (shell ? `"${a}"` : a)),
        {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
          shell,
        },
      );
      child.once("error", () =>
        reject(new ServiceError("editor_not_found", `The editor could not start: ${command}`)),
      );
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    });
  };
}
