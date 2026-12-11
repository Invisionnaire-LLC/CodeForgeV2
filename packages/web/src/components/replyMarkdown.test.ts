import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import { FileLinks } from "./FileChip.tsx";
import { codeFileTarget, fileTarget } from "./fileLinks.ts";
import { Markdown } from "./Markdown.tsx";
import {
  type TableNode,
  tableCsv,
  tableHtml,
  tableMarkdown,
  tableText,
  tableTsv,
} from "./tableCopy.ts";

/** The table element markdown makes from `source`, as the reply's table receives it. */
function tableOf(source: string): TableNode {
  let found: TableNode | undefined;
  const table = ({ node }: { node?: TableNode | undefined }) => {
    found = node;
    return null;
  };
  renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], components: { table } }, source),
  );
  if (!found) throw new Error("no table");
  return found;
}

const SOURCE = [
  "| Layer | Tech | Notes |",
  "| :--- | :---: | ---: |",
  "| UI | **React 19** | Runs in `StrictMode` |",
  '| Data | a, b | say "hi" \\| bye |',
].join("\n");

describe("a reply's table can be copied (decision 303)", () => {
  it("reads the cells as text, the header first, with each column's alignment", () => {
    expect(tableText(tableOf(SOURCE))).toEqual({
      rows: [
        ["Layer", "Tech", "Notes"],
        ["UI", "React 19", "Runs in StrictMode"],
        ["Data", "a, b", 'say "hi" | bye'],
      ],
      align: ["left", "center", "right"],
    });
  });

  it("copies as Markdown that keeps a pipe in its cell", () => {
    expect(tableMarkdown(tableText(tableOf(SOURCE)))).toBe(
      [
        "| Layer | Tech | Notes |",
        "| :--- | :---: | ---: |",
        "| UI | React 19 | Runs in StrictMode |",
        '| Data | a, b | say "hi" \\| bye |',
      ].join("\n"),
    );
  });

  it("copies as CSV, quoting cells with commas or quotes", () => {
    expect(tableCsv(tableText(tableOf(SOURCE)))).toBe(
      ["Layer,Tech,Notes", "UI,React 19,Runs in StrictMode", 'Data,"a, b","say ""hi"" | bye"'].join(
        "\n",
      ),
    );
  });

  it("copies for documents as escaped HTML, and for spreadsheets as tab-separated text", () => {
    const text = tableText(tableOf("| a |\n| - |\n| <b>&</b> |"));
    expect(tableHtml(text)).toBe(
      "<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>&lt;b&gt;&amp;&lt;/b&gt;</td></tr></tbody></table>",
    );
    expect(tableTsv(tableText(tableOf(SOURCE))).split("\n")[0]).toBe("Layer\tTech\tNotes");
  });

  it("draws the table in its own scrolling box with a copy button under it", () => {
    const html = renderToStaticMarkup(createElement(Markdown, { text: SOURCE }));
    expect(html).toContain('<div class="md-table"><div class="md-table-scroll"><table>');
    expect(html).toContain('aria-label="Copy table"');
  });
});

describe("a file a reply points at opens in the editor (decision 303)", () => {
  it("reads a link's address as a file, with the line it names", () => {
    expect(fileTarget("src/app.ts")).toEqual({ path: "src/app.ts" });
    expect(fileTarget("src/app.ts:42")).toEqual({ path: "src/app.ts", line: 42 });
    expect(fileTarget("src/app.ts:42:7")).toEqual({ path: "src/app.ts", line: 42 });
    expect(fileTarget("src/app.ts#L42-L50")).toEqual({ path: "src/app.ts", line: 42 });
    expect(fileTarget("/Users/me/a%20b.ts")).toEqual({ path: "/Users/me/a b.ts" });
    expect(fileTarget("file:///Users/me/a.ts")).toEqual({ path: "/Users/me/a.ts" });
    expect(fileTarget("file:///C:/code/a.ts")).toEqual({ path: "C:/code/a.ts" });
    expect(fileTarget("C:\\code\\a.ts:3")).toEqual({ path: "C:\\code\\a.ts", line: 3 });
  });

  it("leaves web addresses, other schemes, headings and folders alone", () => {
    for (const href of ["https://x.dev/a.ts", "mailto:a@b.c", "javascript:alert(1)", "#notes"]) {
      expect(fileTarget(href), href).toBeNull();
    }
    expect(fileTarget("//x.dev/a.ts")).toBeNull();
    expect(fileTarget("src/")).toBeNull();
    expect(fileTarget("")).toBeNull();
  });

  it("reads inline code as a file only when all of it is a path with a folder", () => {
    expect(codeFileTarget("src/app.ts:42")).toEqual({ path: "src/app.ts", line: 42 });
    expect(codeFileTarget("./notes/decisions.md")).toEqual({ path: "./notes/decisions.md" });
    expect(codeFileTarget("/etc/hosts.conf")).toEqual({ path: "/etc/hosts.conf" });
    for (const text of [
      "app.ts",
      "react-dom/server",
      "pnpm verify",
      "a/b.ts c",
      "https://x.dev/a.js",
    ]) {
      expect(codeFileTarget(text), text).toBeNull();
    }
  });

  it("draws a file as a chip on the thread page, and as plain text elsewhere", () => {
    const text = "See [app.ts](src/app.ts:42) and `src/b.ts`, or [the site](https://x.dev).";
    const page = renderToStaticMarkup(
      createElement(FileLinks, { value: async () => {} }, createElement(Markdown, { text })),
    );
    expect(page).toContain('title="Open src/app.ts at line 42 in the editor"');
    expect(page).toContain('title="Open src/b.ts in the editor"');
    expect(page).toContain('<a href="https://x.dev" target="_blank" rel="noopener noreferrer">');
    const elsewhere = renderToStaticMarkup(createElement(Markdown, { text }));
    expect(elsewhere).not.toContain("file-chip");
    expect(elsewhere).toContain("<span>app.ts</span>");
    expect(elsewhere).toContain("<code>src/b.ts</code>");
  });
});
