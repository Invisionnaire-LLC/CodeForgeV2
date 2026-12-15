import { realpath } from "node:fs/promises";
import path from "node:path";
import type { ErrorCode } from "@codeforge/contracts";

/** A rejected path, with a code the client can explain. */
export class PathError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "PathError";
    this.code = code;
  }
}

/** The one path utility (07): Windows drive letters, UNC and WSL paths, case rules. */
function pathApi(platform: NodeJS.Platform = process.platform) {
  return platform === "win32" ? path.win32 : path.posix;
}

/** Whether `child` is `parent` or inside it, lexically. Case-insensitive on Windows. */
export function isInside(
  parent: string,
  child: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const p = pathApi(platform);
  const norm = (s: string) => (platform === "win32" ? s.toLowerCase() : s);
  const rel = p.relative(norm(p.resolve(parent)), norm(p.resolve(child)));
  return rel === "" || (!rel.startsWith("..") && !p.isAbsolute(rel));
}

/**
 * Whether opening this normalized absolute path stays on this computer. On Windows a network path
 * signs the user in to the host it names, so only a drive or WSL counts; elsewhere every path does.
 */
export function isOnThisComputer(
  absolute: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  return platform !== "win32" || /^([a-z]:\\|\\\\wsl(\$|\.localhost)\\)/i.test(absolute);
}

/** A client path in slash form, relative to the root (what the wire carries). */
export function toWire(root: string, absolute: string, platform = process.platform): string {
  return pathApi(platform).relative(root, absolute).split(pathApi(platform).sep).join("/");
}

/** Realpath of the deepest existing ancestor, plus the part below it that does not exist yet. */
export async function realpathOfExisting(
  absolute: string,
  platform: NodeJS.Platform,
): Promise<string> {
  const p = pathApi(platform);
  let current = absolute;
  const rest: string[] = [];
  for (;;) {
    try {
      const real = await realpath(current);
      return rest.length > 0 ? p.join(real, ...rest.reverse()) : real;
    } catch {
      const parent = p.dirname(current);
      if (parent === current) return absolute;
      rest.push(p.basename(current));
      current = parent;
    }
  }
}

/**
 * Resolves a client-supplied path against a project root and rejects it if it escapes the root,
 * lexically (`..`, absolute paths elsewhere, other drives) or through a symlink (07, S37).
 * Returns the absolute path to use.
 */
export async function resolveInside(
  root: string,
  requested: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  const p = pathApi(platform);
  if (requested.includes("\0")) {
    throw new PathError("path_outside_project", "That path is not valid.");
  }
  const target = p.resolve(root, requested === "" ? "." : requested);
  if (!isInside(root, target, platform)) {
    throw new PathError("path_outside_project", "That path is outside the project.");
  }
  const realRoot = await realpath(root).catch(() => {
    throw new PathError("workspace_missing", `The project folder is missing: ${root}`);
  });
  const realTarget = await realpathOfExisting(target, platform);
  if (!isInside(realRoot, realTarget, platform)) {
    throw new PathError("path_outside_project", "That path leads outside the project.");
  }
  return target;
}
