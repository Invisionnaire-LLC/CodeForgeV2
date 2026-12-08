import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import type { TodoItem, TodoList, TodoSection } from "@codeforge/contracts";
import { resolveInside } from "../workspace/paths.ts";
import { ServiceError } from "./errors.ts";

/**
 * The to-do list (decision 240): the `TODO.md` at the top of a thread's folder, read as headings
 * and list items. It is the only file a client can write, and only by adding an item or ticking a
 * box, so the rest of the file stays byte for byte as it was.
 */

const NEW_FILE = "TODO.md";
const MAX_BYTES = 1_000_000;

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \t]+(?:\[([ xX])\][ \t]+)?(\S.*)$/;
const BOX = /^([ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)[ xX](\][ \t]+\S)/;
/** A thematic break (`---`, `* * *`), which would otherwise read as a bullet. */
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const FENCE = /^[ \t]*(`{3,}|~{3,})/;

interface ParsedItem extends TodoItem {
  /** The last line that belongs to the item. */
  last: number;
  marker: string;
  indent: number;
}

interface ParsedSection extends TodoSection {
  items: ParsedItem[];
  level: number;
  /** The lines under the heading: from `start` up to, not including, `end`. */
  start: number;
  end: number;
}

/** Leading white space in columns, a tab reaching the next multiple of four. */
function indentOf(line: string): number {
  let columns = 0;
  for (const char of line) {
    if (char === " ") columns += 1;
    else if (char === "\t") columns += 4 - (columns % 4);
    else break;
  }
  return columns;
}

function parse(lines: readonly string[]): ParsedSection[] {
  let section: ParsedSection = {
    title: null,
    line: null,
    level: 0,
    start: 0,
    end: lines.length,
    items: [],
  };
  const sections = [section];
  let item: ParsedItem | null = null;
  /** The indents of the items the next one could nest under. */
  let open: number[] = [];
  let gap = false;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = (lines[i] ?? "").replace(/\r$/, "");
    const trimmed = line.trim();
    if (fence !== null) {
      // Nothing inside a code block is a heading or an item.
      if (trimmed.startsWith(fence) && [...trimmed].every((char) => char === fence?.[0])) {
        fence = null;
      }
      if (item) item.last = i;
      continue;
    }
    if (trimmed === "") {
      gap = true;
      continue;
    }
    const indent = indentOf(line);
    const continues = item !== null && (!gap || indent > item.indent);
    gap = false;
    const fenceStart = FENCE.exec(line);
    if (fenceStart) {
      fence = fenceStart[1] ?? null;
      if (item && continues) item.last = i;
      else item = null;
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      section.end = i;
      section = {
        title: (heading[2] ?? "").trim(),
        line: i,
        level: (heading[1] ?? "").length,
        start: i + 1,
        end: lines.length,
        items: [],
      };
      sections.push(section);
      item = null;
      open = [];
      continue;
    }
    if (RULE.test(line)) {
      item = null;
      open = [];
      continue;
    }
    const bullet = ITEM.exec(line);
    if (bullet) {
      while (open.length > 0 && (open.at(-1) ?? 0) >= indent) open.pop();
      item = {
        line: i,
        raw: line,
        text: (bullet[4] ?? "").trim(),
        done: bullet[3] === undefined ? null : bullet[3] !== " ",
        depth: open.length,
        last: i,
        marker: bullet[2] ?? "-",
        indent,
      };
      open.push(indent);
      section.items.push(item);
      continue;
    }
    if (item && continues) {
      item.text += ` ${trimmed}`;
      item.last = i;
      continue;
    }
    // A paragraph of its own: it ends the items indented as far as it or further.
    item = null;
    while (open.length > 0 && (open.at(-1) ?? 0) >= indent) open.pop();
  }
  return sections;
}

/** A section the list shows: one with items, or an empty one that is not the file's title. */
const shown = (section: ParsedSection) =>
  section.items.length > 0 || (section.line !== null && section.level > 1);

/** The headings and items of a to-do file. */
export function parseTodo(text: string): TodoSection[] {
  return parse(text.split("\n"))
    .filter(shown)
    .map(({ title, line, items }) => ({
      title,
      line,
      items: items.map(({ line, raw, text, done, depth }) => ({ line, raw, text, done, depth })),
    }));
}

const stale = () =>
  new ServiceError("stale_order", "The to-do file changed in the meantime; try again.");

/**
 * The file with one more unticked item at the end of a section: the one whose heading is on
 * `sectionLine`, or the first the list shows. Nothing else in the file changes.
 */
export function withTodoItem(text: string, entry: string, sectionLine: number | null): string {
  const lines = text.split("\n");
  const carriage = text.includes("\r\n") ? "\r" : "";
  if (lines.at(-1) !== "") {
    // The last line has no line ending yet.
    lines[lines.length - 1] += carriage;
    lines.push("");
  }
  const sections = parse(lines);
  const target =
    sectionLine === null
      ? (sections.find(shown) ?? sections.at(-1))
      : sections.find((section) => section.line === sectionLine);
  if (!target) throw stale();
  let last = target.end - 1;
  while (last >= target.start && (lines[last] ?? "").trim() === "") last--;
  const top = target.items.findLast((item) => item.depth === 0);
  const added: string[] = [];
  let at = target.start;
  if (last < target.start) {
    // Nothing under the heading yet.
    if (target.line !== null) added.push("");
  } else {
    at = last + 1;
    const listEndsIt = target.items.at(-1)?.last === last;
    // Items set apart by empty lines stay that way.
    const apart =
      top !== undefined && target.items[0] !== top && (lines[top.line - 1] ?? "").trim() === "";
    if (!listEndsIt || apart) added.push("");
  }
  const marker = top && /^[-*+]$/.test(top.marker) ? top.marker : "-";
  added.push(`${marker} [ ] ${entry.replace(/\s+/g, " ").trim()}`);
  if (at < lines.length - 1 && (lines[at] ?? "").trim() !== "") added.push("");
  lines.splice(at, 0, ...added.map((line) => line + carriage));
  return lines.join("\n");
}

/**
 * The file with one item's box ticked or cleared. The item is the line `line` when it still reads
 * `raw`, else the only line that does; a file edited past that is refused.
 */
export function withTodoDone(text: string, line: number, raw: string, done: boolean): string {
  const lines = text.split("\n");
  const reads = (index: number) => lines[index]?.replace(/\r$/, "") === raw;
  let at = reads(line) ? line : -1;
  if (at < 0) {
    const found = lines.flatMap((_, index) => (reads(index) ? [index] : []));
    if (found.length === 1) at = found[0] ?? -1;
  }
  const current = lines[at];
  if (current === undefined) throw stale();
  if (!BOX.test(current)) {
    throw new ServiceError("validation_failed", "That item has no box to tick.");
  }
  lines[at] = current.replace(BOX, (_, before: string, after: string) =>
    [before, done ? "x" : " ", after].join(""),
  );
  return lines.join("\n");
}

async function load(root: string): Promise<{ file: string | null; path: string; text: string }> {
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => !entry.isDirectory() && /^todo\.md$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  const file = names.includes(NEW_FILE) ? NEW_FILE : (names[0] ?? null);
  // A link that leads out of the folder is refused, as for every other file (07, S37).
  const path = await resolveInside(root, file ?? NEW_FILE);
  if (file === null) return { file, path, text: "" };
  if ((await stat(path)).size > MAX_BYTES) {
    throw new ServiceError("file_too_large", `${file} is too large to show as a list.`);
  }
  return { file, path, text: await readFile(path, "utf8") };
}

export async function readTodo(root: string): Promise<TodoList> {
  const { file, text } = await load(root);
  return { file, sections: parseTodo(text) };
}

/** Edits of one folder's file run one after another, so two quick clicks cannot cross. */
const turns = new Map<string, Promise<unknown>>();

function edit(root: string, change: (text: string) => string): Promise<TodoList> {
  const work = async (): Promise<TodoList> => {
    const { file, path, text } = await load(root);
    const next = change(text);
    await writeFile(path, next, "utf8");
    return { file: file ?? NEW_FILE, sections: parseTodo(next) };
  };
  const turn = (turns.get(root) ?? Promise.resolve()).then(work, work);
  const settled = turn.catch(() => undefined);
  turns.set(root, settled);
  void settled.then(() => {
    if (turns.get(root) === settled) turns.delete(root);
  });
  return turn;
}

export function addTodo(root: string, entry: string, section: number | null): Promise<TodoList> {
  return edit(root, (text) => withTodoItem(text, entry, section));
}

export function setTodoDone(
  root: string,
  line: number,
  raw: string,
  done: boolean,
): Promise<TodoList> {
  return edit(root, (text) => withTodoDone(text, line, raw, done));
}
