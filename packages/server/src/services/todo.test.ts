import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  addTodo,
  parseTodo,
  readTodo,
  setTodoDone,
  todoFiles,
  withTodoDone,
  withTodoItem,
} from "./todo.ts";

const PROSE = [
  "# To do",
  "",
  "Work set aside for later.",
  "",
  "## Later",
  "",
  "- **Install themes.** Built-in themes work today. Installing",
  "  one from GitHub needs a sandbox.",
  "",
  "- **Onboarding.** Asks a few questions.",
  "  - First question: the coding style.",
  "    - **Craftsman**: reads the code.",
  "  - Still open: the other questions.",
  "",
  "## Parked",
  "",
  "- [ ] Auto-update",
  "- [x] Sign the macOS build",
  "",
].join("\n");

describe("reading a to-do file (decision 240)", () => {
  it("reads headings as sections and bullets as items, with their boxes, nesting and wrapped lines", () => {
    const sections = parseTodo(PROSE);
    expect(sections.map((s) => [s.title, s.line])).toEqual([
      ["Later", 4],
      ["Parked", 14],
    ]);
    expect(sections[0]?.items.map((i) => [i.line, i.depth, i.done, i.text])).toEqual([
      [
        6,
        0,
        null,
        "**Install themes.** Built-in themes work today. Installing one from GitHub needs a sandbox.",
      ],
      [9, 0, null, "**Onboarding.** Asks a few questions."],
      [10, 1, null, "First question: the coding style."],
      [11, 2, null, "**Craftsman**: reads the code."],
      [12, 1, null, "Still open: the other questions."],
    ]);
    expect(sections[1]?.items.map((i) => [i.done, i.text, i.raw])).toEqual([
      [false, "Auto-update", "- [ ] Auto-update"],
      [true, "Sign the macOS build", "- [x] Sign the macOS build"],
    ]);
  });

  it("keeps items before the first heading, an empty section below the title, and skips code and rules", () => {
    const sections = parseTodo(
      [
        "* [X] first",
        "1. second",
        "",
        "a paragraph",
        "",
        "---",
        "```",
        "- [ ] not an item",
        "# not a heading",
        "```",
        "## Empty",
        "# Also a title",
      ].join("\r\n"),
    );
    expect(sections).toEqual([
      {
        title: null,
        line: null,
        items: [
          { line: 0, raw: "* [X] first", text: "first", done: true, depth: 0 },
          { line: 1, raw: "1. second", text: "second", done: null, depth: 0 },
        ],
      },
      { title: "Empty", line: 10, items: [] },
    ]);
    expect(parseTodo("")).toEqual([]);
  });
});

describe("editing a to-do file (decision 240)", () => {
  it("ticks and clears one box and leaves every other byte alone", () => {
    const crlf = "- [ ] one\r\n- [ ] two\r\n";
    expect(withTodoDone(crlf, 1, "- [ ] two", true)).toBe("- [ ] one\r\n- [x] two\r\n");
    expect(withTodoDone("  3) [X]  kept  spacing", 0, "  3) [X]  kept  spacing", false)).toBe(
      "  3) [ ]  kept  spacing",
    );
  });

  it("finds an item that moved, and refuses one that changed, is ambiguous or has no box", () => {
    const moved = "# New heading\n\n- [ ] one\n- [ ] two\n";
    expect(withTodoDone(moved, 1, "- [ ] two", true)).toBe(
      "# New heading\n\n- [ ] one\n- [x] two\n",
    );
    expect(() => withTodoDone(moved, 1, "- [ ] three", true)).toThrow(
      expect.objectContaining({ code: "stale_order" }),
    );
    expect(() => withTodoDone("- [ ] same\n\n- [ ] same\n", 1, "- [ ] same", true)).toThrow(
      expect.objectContaining({ code: "stale_order" }),
    );
    expect(() => withTodoDone("- plain\n", 0, "- plain", true)).toThrow(
      expect.objectContaining({ code: "validation_failed" }),
    );
  });

  it("adds at the end of the first section, or of the one named, in the list's own style", () => {
    // Items set apart by empty lines stay apart; the next heading keeps its empty line.
    expect(withTodoItem(PROSE, "  Ship\nit  ", null)).toBe(
      PROSE.replace(
        "  - Still open: the other questions.\n",
        "  - Still open: the other questions.\n\n- [ ] Ship it\n",
      ),
    );
    expect(withTodoItem(PROSE, "Wake runs", 14)).toBe(`${PROSE}- [ ] Wake runs\n`);
    expect(() => withTodoItem(PROSE, "x", 3)).toThrow(
      expect.objectContaining({ code: "stale_order" }),
    );
    expect(withTodoItem("* [ ] one\r\n* [ ] two", "three", null)).toBe(
      "* [ ] one\r\n* [ ] two\r\n* [ ] three\r\n",
    );
  });

  it("adds under an empty heading, after a paragraph, and into an empty file", () => {
    expect(withTodoItem("## Now\n## Next\n", "a", 0)).toBe("## Now\n\n- [ ] a\n\n## Next\n");
    expect(withTodoItem("# Tasks\n\nSome words.\n", "a", null)).toBe(
      "# Tasks\n\nSome words.\n\n- [ ] a\n",
    );
    expect(withTodoItem("", "a", null)).toBe("- [ ] a\n");
  });
});

describe("the to-do file on disk (decision 240)", () => {
  let base: string;
  let root: string;
  beforeEach(async () => {
    base = await mkdtemp(path.join(tmpdir(), "cf-todo-"));
    root = path.join(base, "app");
    await mkdir(root);
  });
  afterEach(async () => {
    await rm(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  it("starts TODO.md with the first item, then edits it, each edit after the last", async () => {
    expect(await readTodo(root)).toEqual({ file: null, files: [], sections: [] });
    const lists = await Promise.all([
      addTodo(root, "one", null),
      addTodo(root, "two", null),
      addTodo(root, "three", null),
    ]);
    expect(lists.at(-1)?.file).toBe("TODO.md");
    expect(await readFile(path.join(root, "TODO.md"), "utf8")).toBe(
      "- [ ] one\n- [ ] two\n- [ ] three\n",
    );
    const after = await setTodoDone(root, 1, "- [ ] two", true);
    expect(after.sections[0]?.items.map((i) => i.done)).toEqual([false, true, false]);
    expect(await readTodo(root)).toEqual(after);
  });

  it("uses the folder's own file whatever its case, and only at the top of the folder", async () => {
    await mkdir(path.join(root, "docs"));
    await writeFile(path.join(root, "docs", "TODO.md"), "- [ ] elsewhere\n");
    await writeFile(path.join(root, "todo.md"), "- [ ] here\n");
    expect((await addTodo(root, "more", null)).file).toBe("todo.md");
    expect(await readFile(path.join(root, "todo.md"), "utf8")).toBe("- [ ] here\n- [ ] more\n");
    expect(await readFile(path.join(root, "docs", "TODO.md"), "utf8")).toBe("- [ ] elsewhere\n");
  });

  it("refuses a file that is a link out of the folder, and one too large to list", async () => {
    const outside = path.join(base, "outside.md");
    await writeFile(outside, "- [ ] theirs\n");
    await symlink(outside, path.join(root, "TODO.md"));
    await expect(readTodo(root)).rejects.toMatchObject({ code: "path_outside_project" });
    await expect(addTodo(root, "mine", null)).rejects.toMatchObject({
      code: "path_outside_project",
    });
    expect(await readFile(outside, "utf8")).toBe("- [ ] theirs\n");
    await rm(path.join(root, "TODO.md"));
    await writeFile(path.join(root, "TODO.md"), "x".repeat(1_000_001));
    await expect(readTodo(root)).rejects.toMatchObject({ code: "file_too_large" });
  });

  it("lists the Markdown files with boxes at the top and under docs/, and opens any (decision 366)", async () => {
    await mkdir(path.join(root, "docs", "plans"), { recursive: true });
    await mkdir(path.join(root, "src"));
    await writeFile(path.join(root, "TODO.md"), "- [ ] now\n");
    await writeFile(path.join(root, "ROADMAP.md"), "## MVP\n\n1. [x] done\n");
    await writeFile(path.join(root, "README.md"), "# App\n\n- a bullet\n");
    await writeFile(path.join(root, "docs", "plans", "PLAN.md"), "* [ ] step\n");
    await writeFile(path.join(root, "src", "notes.md"), "- [ ] deep\n");
    await writeFile(path.join(root, "notes.txt"), "- [ ] not markdown\n");
    const list = await readTodo(root);
    expect(list.file).toBe("TODO.md");
    expect(list.files).toEqual(["ROADMAP.md", "TODO.md", "docs/plans/PLAN.md"]);

    // A file with no boxes opens all the same, and is listed while it is the one shown.
    const readme = await readTodo(root, "README.md");
    expect(readme.files[0]).toBe("README.md");
    expect(readme.sections[0]?.items[0]?.done).toBeNull();
    const added = await addTodo(root, "first box", null, "README.md");
    expect(added.files).toEqual(["README.md", "ROADMAP.md", "TODO.md", "docs/plans/PLAN.md"]);
    expect(await readFile(path.join(root, "README.md"), "utf8")).toBe(
      "# App\n\n- a bullet\n- [ ] first box\n",
    );
    await setTodoDone(root, 0, "* [ ] step", true, "docs/plans/PLAN.md");
    expect(await readFile(path.join(root, "docs", "plans", "PLAN.md"), "utf8")).toBe(
      "* [x] step\n",
    );
    expect(await readFile(path.join(root, "TODO.md"), "utf8")).toBe("- [ ] now\n");

    expect((await todoFiles(root)).files).toEqual([
      "README.md",
      "ROADMAP.md",
      "TODO.md",
      "src/notes.md",
      "docs/plans/PLAN.md",
    ]);
  });

  it("refuses a chosen file that is not Markdown, not there, or outside the folder", async () => {
    await writeFile(path.join(base, "outside.md"), "- [ ] theirs\n");
    await writeFile(path.join(root, "notes.txt"), "- [ ] x\n");
    await expect(readTodo(root, "notes.txt")).rejects.toMatchObject({ code: "validation_failed" });
    await expect(readTodo(root, "../outside.md")).rejects.toMatchObject({
      code: "validation_failed",
    });
    await expect(readTodo(root, "missing.md")).rejects.toMatchObject({ code: "not_found" });
    await expect(addTodo(root, "x", null, "missing.md")).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(readTodo(root, path.join(base, "outside.md"))).rejects.toMatchObject({
      code: "path_outside_project",
    });
  });
});
