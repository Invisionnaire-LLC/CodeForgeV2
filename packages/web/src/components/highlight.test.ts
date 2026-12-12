import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ShellRunner } from "./CodeBlock.tsx";
import { highlight, languageFor, loadHighlighter, onHighlighter } from "./highlight.ts";
import { Markdown } from "./Markdown.tsx";

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));
const fence = (language: string, code: string) => `\`\`\`${language}\n${code}\n\`\`\``;
/** What a reader sees: the markup's text with tags removed and entities read back. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&");
/** The code a block shows, without the strip above it that names the language. */
const codeOf = (html: string) => textOf(html.slice(html.indexOf("<pre>")));

describe("code blocks are highlighted (decision 235)", () => {
  it("knows the names agents write for a language", () => {
    expect(languageFor("ts")).toBe("typescript");
    expect(languageFor("TSX")).toBe("typescript");
    expect(languageFor("sh")).toBe("bash");
    expect(languageFor("yml")).toBe("yaml");
    expect(languageFor("html")).toBe("xml");
    expect(languageFor("python")).toBe("python");
    expect(languageFor("brainfuck")).toBeNull();
    expect(languageFor("")).toBeNull();
    // A name is looked up, never used as a property of the table.
    expect(languageFor("constructor")).toBeNull();
  });

  it("has nothing to show until the highlighter is loaded, then tells its listeners", async () => {
    expect(highlight("python", "def f(): pass")).toBeNull();
    let told = 0;
    const stop = onHighlighter(() => {
      told += 1;
    });
    await loadHighlighter();
    expect(told).toBe(1);
    expect(highlight("python", "def f(): pass")).not.toBeNull();
    stop();
  });

  it("has a grammar for every language it names", async () => {
    await loadHighlighter();
    const names = ["bash", "c", "cpp", "csharp", "css", "diff", "dockerfile", "go", "graphql"];
    names.push("ini", "java", "javascript", "json", "kotlin", "lua", "markdown", "php", "python");
    names.push("ruby", "rust", "sql", "swift", "typescript", "xml", "yaml");
    for (const name of names) {
      expect(languageFor(name), name).toBe(name);
      expect(highlight(name, "x"), name).not.toBeNull();
    }
  });

  it("draws a fenced block in its language's colours", async () => {
    await loadHighlighter();
    const html = render(fence("ts", "const answer = 42;"));
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-number">42</span>');
    expect(codeOf(html)).toBe("const answer = 42;\n");
  });

  it("names the block's language above it, beside a copy button (decision 302)", () => {
    const html = render(fence("ts", "const answer = 42;"));
    expect(html).toContain(
      '<div class="code-block-header"><span>ts</span><span class="code-block-actions"><button',
    );
    expect(html).toContain('aria-label="Copy code"');
  });

  it("gives a one-line shell block a Run button on the thread page only (decision 305)", () => {
    const onPage = (text: string) =>
      renderToStaticMarkup(
        createElement(
          ShellRunner,
          { value: async () => undefined },
          createElement(Markdown, { text }),
        ),
      );
    expect(onPage(fence("bash", "pnpm verify"))).toContain(
      'aria-label="Run in a terminal; its output goes to the agent"',
    );
    expect(onPage(fence("bash", "cd app\nnpm test"))).not.toContain("Run in a terminal");
    expect(onPage(fence("ts", "const a = 1;"))).not.toContain("Run in a terminal");
    expect(render(fence("bash", "pnpm verify"))).not.toContain("Run in a terminal");
    // A block still being written may not be the whole command yet.
    const writing = renderToStaticMarkup(
      createElement(
        ShellRunner,
        { value: async () => undefined },
        createElement(Markdown, { text: fence("bash", "rm -rf build"), streaming: true }),
      ),
    );
    expect(writing).not.toContain("Run in a terminal");
  });

  it("keeps the code's own text, markup in it included", async () => {
    await loadHighlighter();
    const code = '<script>alert("a & b")</script>';
    const html = render(fence("html", code));
    expect(html).not.toContain("<script>");
    expect(html).toContain("hljs-");
    expect(codeOf(html)).toBe(`${code}\n`);
  });

  it("leaves a block plain when it names no language, or one not known", () => {
    for (const language of ["", "brainfuck"]) {
      const html = render(fence(language, "const answer = 42;"));
      expect(html).not.toContain("hljs-");
      expect(codeOf(html)).toBe("const answer = 42;\n");
    }
  });

  it("leaves inline code and very long blocks plain", async () => {
    await loadHighlighter();
    expect(render("Use `const` here.")).toBe("<p>Use <code>const</code> here.</p>");
    expect(highlight("typescript", "const a = 1;\n".repeat(10_000))).toBeNull();
  });
});
