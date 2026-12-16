import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { SkillEntry } from "@codeforge/contracts";
import type { Logger } from "@codeforge/shared";

/** The plugin's name, which the CLI puts before each skill's: `skills:pdf`. */
const PLUGIN = "skills";

/** The folders directly inside `dir` that hold a skill, by name, with when each last changed. */
function skillsIn(dir: string): { name: string; folder: string; changed: number }[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    // Dot folders are Claude's own: deleted skills and half-finished downloads.
    if (name.startsWith(".")) return [];
    const folder = path.join(dir, name);
    const file = statSync(path.join(folder, "SKILL.md"), { throwIfNoEntry: false });
    return file?.isFile() ? [{ name, folder, changed: file.mtimeMs }] : [];
  });
}

/**
 * The skills on this machine, name to folder (decision 343): the user's own in `~/.claude/skills`,
 * then those Claude keeps in step with each claude.ai account in `synced/<account>`. The user's own
 * wins a shared name; between two accounts' copies, the newer one does.
 */
export function findSkills(claudeDir: string): Map<string, string> {
  const own = path.join(claudeDir, "skills");
  const synced = path.join(own, "synced");
  const accounts = existsSync(synced)
    ? readdirSync(synced).filter((name) => !name.startsWith("."))
    : [];
  const found = new Map<string, string>();
  const copies = accounts
    .flatMap((account) => skillsIn(path.join(synced, account)))
    .sort((a, b) => b.changed - a.changed);
  for (const { name, folder } of [...skillsIn(own), ...copies]) {
    if (!found.has(name)) found.set(name, folder);
  }
  return found;
}

/** The header of a SKILL.md: its top-level keys, folded and quoted values as plain text. */
export function skillHeader(text: string): Record<string, string> {
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "";
  const values: Record<string, string> = {};
  // A key starts its line; the indented or empty lines under it go on with its value.
  for (const match of header.matchAll(/^([\w-]+):(.*(?:\r?\n(?:[ \t].*|(?=\r?\n)))*)/gm)) {
    const value = (match[2] ?? "")
      .replace(/^\s*[>|][+-]?\d*[ \t]*(?=\r?\n|$)/, "")
      .replace(/\s+/g, " ")
      .trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    const inner = quoted?.[2] ?? value;
    values[match[1] ?? ""] =
      quoted?.[1] === '"'
        ? inner.replace(/\\(["\\])/g, "$1")
        : quoted
          ? inner.replace(/''/g, "'")
          : value;
  }
  return values;
}

/**
 * The skills the user can call from the message box, by name (decision 361). One that says it is
 * for the agent alone (`user-invocable: false`) is left out, as is one that cannot be read.
 */
export function listSkills(claudeDir: string): SkillEntry[] {
  return [...findSkills(claudeDir)]
    .flatMap(([name, folder]) => {
      try {
        const header = skillHeader(readFileSync(path.join(folder, "SKILL.md"), "utf8"));
        if (header["user-invocable"] === "false") return [];
        const description = (header.description ?? "").slice(0, 300);
        return [{ name, command: `/${PLUGIN}:${name}`, description }];
      } catch {
        return [];
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Brings `pluginDir`, a Claude plugin of links to those skills, up to date and returns it; null
 * when there are none or it cannot be written, and the session then starts without them. A plugin
 * loads the skills alone: the user's settings, hooks and permissions stay out (05).
 */
export function skillsPlugin(claudeDir: string, pluginDir: string, logger: Logger): string | null {
  try {
    const skills = findSkills(claudeDir);
    const links = path.join(pluginDir, "skills");
    mkdirSync(links, { recursive: true });
    mkdirSync(path.join(pluginDir, ".claude-plugin"), { recursive: true });
    writeFileSync(
      path.join(pluginDir, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: PLUGIN, version: "1.0.0", description: "Skills on this computer" }),
    );
    // Links that are still right stay, as running sessions read through them.
    const kept = new Set<string>();
    for (const name of readdirSync(links)) {
      const link = path.join(links, name);
      if (readlinkSync(link) === skills.get(name)) kept.add(name);
      else unlinkSync(link);
    }
    for (const [name, folder] of skills) {
      // A junction needs no special rights on Windows; elsewhere the type is ignored.
      if (!kept.has(name)) symlinkSync(folder, path.join(links, name), "junction");
    }
    return skills.size > 0 ? pluginDir : null;
  } catch (error) {
    logger.warn("the skills on this machine were not loaded", {
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
