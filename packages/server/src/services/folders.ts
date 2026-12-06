import type { Dirent } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { FolderBrowse } from "@codeforge/contracts";
import { ServiceError } from "./errors.ts";

/** More folders than anyone scrolls through; the rest are left out (and flagged). */
const MAX_FOLDERS = 2000;

/** Windows drives that exist, checked together so a slow network drive delays the rest little. */
async function windowsDrives(): Promise<string[]> {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const found = await Promise.all(
    letters.map((letter) =>
      access(`${letter}:\\`).then(
        () => `${letter}:\\`,
        () => null,
      ),
    ),
  );
  return found.filter((drive): drive is string => drive !== null);
}

/**
 * The folders inside one folder on this machine, for picking a project's folder. Only folder
 * names are listed, never file contents; adding a project already takes any path (admin).
 */
export async function browseFolders(
  requested: string | undefined,
  showHidden: boolean,
  platform: NodeJS.Platform = process.platform,
): Promise<FolderBrowse> {
  const p = platform === "win32" ? path.win32 : path.posix;
  const home = homedir();
  const wanted = requested?.trim() || home;
  if (!p.isAbsolute(wanted)) {
    throw new ServiceError("validation_failed", "Use a full path, starting from the top.");
  }
  const dir = p.resolve(wanted);
  let entries: Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new ServiceError("path_not_found", "That folder does not exist.");
    if (code === "ENOTDIR") {
      throw new ServiceError("path_not_directory", "That path is a file, not a folder.");
    }
    if (code === "EACCES" || code === "EPERM") {
      throw new ServiceError(
        "permission_denied",
        "This computer does not allow reading that folder.",
      );
    }
    throw error;
  }
  const folders: FolderBrowse["folders"] = [];
  let git = false;
  for (const entry of entries) {
    if (entry.name === ".git") git = true;
    if (!showHidden && entry.name.startsWith(".")) continue;
    let isFolder = entry.isDirectory();
    // A link to a folder counts as one; a broken link does not.
    if (!isFolder && entry.isSymbolicLink()) {
      isFolder = await stat(p.join(dir, entry.name)).then(
        (s) => s.isDirectory(),
        () => false,
      );
    }
    if (isFolder) folders.push({ name: entry.name, path: p.join(dir, entry.name) });
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const parent = p.dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    home,
    roots: platform === "win32" ? await windowsDrives() : ["/"],
    folders: folders.slice(0, MAX_FOLDERS),
    git,
    truncated: folders.length > MAX_FOLDERS,
  };
}
