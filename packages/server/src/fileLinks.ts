import { spawn } from "node:child_process";
import { readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { ServiceError } from "./services/errors.ts";
import { isInside, isOnThisComputer, PathError } from "./workspace/paths.ts";

/**
 * Documents that their usual app shows and never runs. Anything that could run code (scripts,
 * apps, installers, web pages, files with macros) must stay off this list.
 */
const DOCUMENTS = new Set(
  (
    "pdf png jpg jpeg gif webp bmp tif tiff heic docx xlsx pptx odt ods odp rtf epub " +
    "mp3 m4a wav ogg flac mp4 m4v mov webm mkv"
  ).split(" "),
);

/** What a click on a file link does: `show` selects it in the file manager and never opens it. */
export interface LinkAction {
  how: "edit" | "open" | "show";
  file: string;
}

/**
 * Decides how a file named by a reply or a terminal opens (decision 359). The thread's own files
 * go to the editor and documents to their usual app, wherever they are. A folder, and every other
 * file outside the thread's folder, is only shown in the file manager. Links are followed first,
 * so a link cannot pass for something it is not.
 */
export async function linkAction(cwd: string, requested: string): Promise<LinkAction> {
  if (requested.includes("\0")) throw new PathError("path_not_found", "That path is not valid.");
  const target = path.resolve(cwd, requested);
  if (!isInside(cwd, target) && !isOnThisComputer(target)) {
    throw new PathError("path_outside_project", "That path is on another computer.");
  }
  const missing = () => new PathError("path_not_found", "That file does not exist.");
  const file = await realpath(target).catch(() => {
    throw missing();
  });
  const root = await realpath(cwd).catch(() => {
    throw new PathError("workspace_missing", `The project folder is missing: ${cwd}`);
  });
  if (!isInside(root, file) && !isOnThisComputer(file)) {
    throw new PathError("path_outside_project", "That path is on another computer.");
  }
  const info = await stat(file).catch(() => {
    throw missing();
  });
  if (info.isDirectory()) {
    // Opening a folder can start a program (a macOS app is a folder), so its first entry is
    // shown instead: the file manager then stands in the folder.
    const entries = await readdir(file).catch((): string[] => []);
    const first = entries.filter((name) => !name.startsWith(".")).sort()[0];
    return { how: "show", file: first ? path.join(file, first) : file };
  }
  if (info.isFile() && DOCUMENTS.has(path.extname(file).slice(1).toLowerCase())) {
    return { how: "open", file };
  }
  return { how: info.isFile() && isInside(root, file) ? "edit" : "show", file };
}

/** The program and arguments that open or show a file on each system. */
export function desktopCommand(
  how: "open" | "show",
  file: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  if (platform === "darwin") {
    return { command: "/usr/bin/open", args: how === "show" ? ["-R", file] : [file] };
  }
  if (platform === "win32") {
    // Passed as written: Explorer wants the quotes after the comma. A Windows name has no quotes.
    return { command: "explorer.exe", args: [how === "show" ? `/select,"${file}"` : `"${file}"`] };
  }
  // No common way to select a file on Linux: its folder opens.
  return { command: "xdg-open", args: [how === "show" ? path.posix.dirname(file) : file] };
}

/** Opens a document in its usual app, or shows a file in the file manager, on this machine. */
export function openOnDesktop(how: "open" | "show", file: string): Promise<void> {
  const { command, args } = desktopCommand(how, file);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      detached: true,
      stdio: "ignore",
      windowsVerbatimArguments: true,
    });
    child.once("error", () =>
      reject(new ServiceError("open_failed", `It could not be opened: ${command} did not start.`)),
    );
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
