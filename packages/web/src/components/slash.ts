import type { SkillEntry } from "@codeforge/contracts";
import type { Mention } from "./mention.ts";

/**
 * The `/` word the caret is in, if any (decision 361). Only one that starts the message counts:
 * the agent runs a skill only from there, and a path such as `/usr/bin` is no skill's name.
 */
export function slashAt(text: string, caret: number): Mention | null {
  const match = /^\s*\/([\w:.-]*)$/.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1] ?? "";
  return { start: caret - query.length - 1, query };
}

/** The skills whose name holds the word, those that start with it first. */
export function matchSkills(skills: readonly SkillEntry[], query: string): SkillEntry[] {
  const word = query.toLowerCase();
  // What was picked before, or typed in full, is matched as it is written: `skills:pdf`.
  const full = word.includes(":");
  const nameOf = (s: SkillEntry) => (full ? s.command.slice(1) : s.name).toLowerCase();
  const held = skills.filter((s) => nameOf(s).includes(word));
  return [
    ...held.filter((s) => nameOf(s).startsWith(word)),
    ...held.filter((s) => !nameOf(s).startsWith(word)),
  ];
}

/** The text with the skill's command in place of the word, and the caret ready for what to do. */
export function insertSkill(
  text: string,
  slash: Mention,
  caret: number,
  skill: SkillEntry,
): { text: string; caret: number } {
  const before = text.slice(0, slash.start) + skill.command;
  // The rest of a word the caret stood inside goes with it.
  const after = text.slice(caret).replace(/^[\w:.-]+/, "");
  const spaced = /^\s/.test(after) ? after : ` ${after}`;
  return { text: before + spaced, caret: before.length + 1 };
}
