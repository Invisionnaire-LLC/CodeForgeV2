import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import type { TodoFiles, TodoItem, TodoList, TodoSection } from "@codeforge/contracts";
import { resolveInside } from "../workspace/paths.ts";
import { ServiceError } from "./errors.ts";
import { candidateFiles } from "./files.ts";

/**
 * The to-do list (decision 240): the `TODO.md` at the top of a thread's folder, or another Markdown
 * file there (decision 366), read as headings and list items. A client changes it only by adding an
 * item or ticking a box, so the rest of the file stays byte for byte as it was.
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

const MARKDOWN = /\.(md|markdown)$/i;
/** A line with a box: what makes a Markdown file a checklist. */
const HAS_BOX = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]+\S/m;
/** Where checklists are looked for: the top of the folder and `docs/`. */
const LOOKED_IN = /^(?:[^/]+|docs\/.+)$/i;
const MAX_FILES = 1000;

/** The folder's Markdown files, by path, git's ignored files left out. */
async function markdownIn(root: string): Promise<string[]> {
  const files = await candidateFiles(root, 50_000).catch(() => []);
  return files
    .filter((file) => MARKDOWN.test(file) && !file.split("/").includes(".git"))
    .sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}

/** Every Markdown file in the folder, for opening one by hand. */
export async function todoFiles(root: string): Promise<TodoFiles> {
  const files = await markdownIn(root);
  return { files: files.slice(0, MAX_FILES), truncated: files.length > MAX_FILES };
}

/** The Markdown files at the top of the folder or under `docs/` with at least one box. */
async function checklists(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of (await markdownIn(root)).filter((f) => LOOKED_IN.test(f)).slice(0, 200)) {
    const path = await resolveInside(root, file).catch(() => null);
    const info = path ? await stat(path).catch(() => null) : null;
    if (!path || !info?.isFile() || info.size > MAX_BYTES) continue;
    if (HAS_BOX.test(await readFile(path, "utf8").catch(() => ""))) found.push(file);
  }
  return found;
}

/** The folder's own to-do file: `TODO.md` in any case at the top, or null. */
async function defaultFile(root: string): Promise<string | null> {
  const names = (await readdir(root, { withFileTypes: true }))
    .filter((entry) => !entry.isDirectory() && /^todo\.md$/i.test(entry.name))
    .map((entry) => entry.name)
    .sort();
  return names.includes(NEW_FILE) ? NEW_FILE : (names[0] ?? null);
}

async function load(
  root: string,
  chosen: string | null,
): Promise<{ file: string | null; path: string; text: string }> {
  if (chosen !== null) {
    const parts = chosen.split(/[\\/]/);
    if (!MARKDOWN.test(chosen) || parts.includes(".git") || parts.includes("..")) {
      throw new ServiceError("validation_failed", "Only a Markdown file in the folder is a list.");
    }
  }
  const file = chosen ?? (await defaultFile(root));
  // A link that leads out of the folder is refused, as for every other file (07, S37).
  const path = await resolveInside(root, file ?? NEW_FILE);
  if (file === null) return { file, path, text: "" };
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) throw new ServiceError("not_found", `${file} is not in the folder.`);
  if (info.size > MAX_BYTES) {
    throw new ServiceError("file_too_large", `${file} is too large to show as a list.`);
  }
  return { file, path, text: await readFile(path, "utf8") };
}

/** The checklists found, with the file shown among them. */
async function listed(root: string, file: string | null): Promise<string[]> {
  const found = await checklists(root);
  return file === null || found.includes(file) ? found : [file, ...found];
}

export async function readTodo(root: string, chosen: string | null = null): Promise<TodoList> {
  const { file, text } = await load(root, chosen);
  return { file, files: await listed(root, file), sections: parseTodo(text) };
}

/** Edits of one folder's file run one after another, so two quick clicks cannot cross. */
const turns = new Map<string, Promise<unknown>>();

function edit(
  root: string,
  chosen: string | null,
  change: (text: string) => string,
): Promise<TodoList> {
  const work = async (): Promise<TodoList> => {
    const { file, path, text } = await load(root, chosen);
    const next = change(text);
    await writeFile(path, next, "utf8");
    const written = file ?? NEW_FILE;
    return { file: written, files: await listed(root, written), sections: parseTodo(next) };
  };
  // One queue for the folder: two names can be the same file (a link, or a case-blind disk).
  const turn = (turns.get(root) ?? Promise.resolve()).then(work, work);
  const settled = turn.catch(() => undefined);
  turns.set(root, settled);
  void settled.then(() => {
    if (turns.get(root) === settled) turns.delete(root);
  });
  return turn;
}

export function addTodo(
  root: string,
  entry: string,
  section: number | null,
  chosen: string | null = null,
): Promise<TodoList> {
  return edit(root, chosen, (text) => withTodoItem(text, entry, section));
}

export function setTodoDone(
  root: string,
  line: number,
  raw: string,
  done: boolean,
  chosen: string | null = null,
): Promise<TodoList> {
  return edit(root, chosen, (text) => withTodoDone(text, line, raw, done));
}
