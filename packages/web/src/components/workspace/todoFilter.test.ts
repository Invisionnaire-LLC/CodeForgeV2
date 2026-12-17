import type { TodoItem, TodoSection } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { filterTodo, withoutDone } from "./todoFilter.ts";

const item = (line: number, text: string, depth = 0): TodoItem => ({
  line,
  raw: `- [ ] ${text}`,
  text,
  done: false,
  depth,
});

const sections: TodoSection[] = [
  { title: null, line: null, items: [item(0, "Write the **release** notes")] },
  {
    title: "Desktop",
    line: 2,
    items: [
      item(3, "Auto-update"),
      item(4, "Sign the Windows build", 1),
      item(5, "Check the macOS notarization", 2),
      item(6, "Tray icon"),
    ],
  },
  { title: "Themes", line: 8, items: [item(9, "Install from GitHub"), item(10, "Preview")] },
];

const texts = (result: TodoSection[]) => result.map((s) => [s.title, s.items.map((i) => i.text)]);

describe("to-do search (decision 262)", () => {
  it("keeps the list as it is for an empty query", () => {
    expect(filterTodo(sections, "  ")).toBe(sections);
  });

  it("matches every word in any case and order, and drops sections left empty", () => {
    expect(texts(filterTodo(sections, "NOTES release"))).toEqual([
      [null, ["Write the **release** notes"]],
    ]);
    expect(filterTodo(sections, "nothing like this")).toEqual([]);
  });

  it("keeps the items a match is nested under", () => {
    expect(texts(filterTodo(sections, "notarization"))).toEqual([
      ["Desktop", ["Auto-update", "Sign the Windows build", "Check the macOS notarization"]],
    ]);
  });

  it("keeps a whole section when its heading matches", () => {
    expect(texts(filterTodo(sections, "themes"))).toEqual([
      ["Themes", ["Install from GitHub", "Preview"]],
    ]);
  });
});

describe("hiding done items (decision 366)", () => {
  const done = (line: number, text: string, depth = 0): TodoItem => ({
    ...item(line, text, depth),
    done: true,
  });

  it("drops ticked items with what is nested under them, and sections left empty", () => {
    const list: TodoSection[] = [
      {
        title: "Setup",
        line: 0,
        items: [done(1, "Install"), item(2, "Under it", 1), item(3, "Backups"), done(4, "Sub", 1)],
      },
      { title: "Shipped", line: 6, items: [done(7, "Launch")] },
      { title: "Empty", line: 9, items: [] },
    ];
    expect(texts(withoutDone(list))).toEqual([
      ["Setup", ["Backups"]],
      ["Empty", []],
    ]);
  });
});
