import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Logger } from "@codeforge/shared";

/** How deep `@file` imports go, as in Claude Code. */
const MAX_DEPTH = 5;
/** A larger file is not instructions someone wrote; it would fill the model's context. */
const MAX_BYTES = 256 * 1024;

const INTRO =
  "The user's and the project's instructions (CLAUDE.md) follow. Follow them as written: they take " +
  "precedence over default behavior.";

/** The folders from the repository's root down to `cwd`; `cwd` alone outside a repository. */
function projectFolders(cwd: string): string[] {
  const folders: string[] = [];
  for (let dir = path.resolve(cwd); ; dir = path.dirname(dir)) {
    folders.unshift(dir);
    // A worktree's `.git` is a file.
    if (existsSync(path.join(dir, ".git"))) return folders;
    if (path.dirname(dir) === dir) return [path.resolve(cwd)];
  }
}

/** The paths a file imports with `@path`; those in code are only text. */
function importsOf(text: string): string[] {
  const prose = text.replace(/^(```|~~~)[\s\S]*?^\1/gm, "").replace(/`[^`\n]*`/g, "");
  return [...prose.matchAll(/(?:^|\s)@([^\s@]+)/g)].map((m) =>
    (m[1] as string).replace(/[.,;:!?)]+$/, ""),
  );
}

const inside = (root: string, file: string) => {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
};

/**
 * The CLAUDE.md files a Claude session in `cwd` follows, as one text; null when there are none
 * (decision 345). They are read here because the CLI loads them only together with the user's
 * settings, hooks and permission rules, which stay out (05).
 *
 * First the user's own: the account folder's, or `~/.claude`'s when the account has none. Then the
 * project's, from the repository's root down to `cwd`. Imports follow the file that names them. A
 * project's files cannot bring in one from outside the project, since nobody is asked first.
 */
export function claudeInstructions(
  cwd: string,
  accountDir: string,
  logger: Logger,
  defaultDir: string = path.join(homedir(), ".claude"),
): string | null {
  const seen = new Set<string>();
  const sections: string[] = [];

  const add = (file: string, root: string | null, depth = 0): void => {
    try {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return;
      const real = realpathSync(file);
      if (seen.has(real) || (root !== null && !inside(root, real))) return;
      seen.add(real);
      if (statSync(real).size > MAX_BYTES) {
        logger.warn("an instructions file is too large and was left out", { file });
        return;
      }
      const text = readFileSync(real, "utf8").trim();
      if (text) sections.push(`Contents of ${file}:\n\n${text}`);
      if (depth >= MAX_DEPTH) return;
      for (const name of importsOf(text)) {
        const target = name.startsWith("~/")
          ? path.join(homedir(), name.slice(2))
          : path.resolve(path.dirname(file), name);
        add(target, root, depth + 1);
      }
    } catch (error) {
      logger.warn("an instructions file could not be read", {
        file,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  };

  const own = path.join(accountDir, "CLAUDE.md");
  add(existsSync(own) ? own : path.join(defaultDir, "CLAUDE.md"), null);

  const folders = projectFolders(cwd);
  const top = folders[0] as string;
  const root = existsSync(top) ? realpathSync(top) : top;
  for (const folder of folders) {
    for (const name of ["CLAUDE.md", path.join(".claude", "CLAUDE.md"), "CLAUDE.local.md"]) {
      add(path.join(folder, name), root);
    }
  }
  return sections.length > 0 ? [INTRO, ...sections].join("\n\n") : null;
}
