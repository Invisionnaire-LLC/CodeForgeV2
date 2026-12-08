import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { highlight, languageFor, loadLanguage, onLanguage } from "./highlight.ts";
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

  it("has nothing to show until the language is loaded, then tells its listeners", async () => {
    expect(highlight("python", "def f(): pass")).toBeNull();
    let told = 0;
    const stop = onLanguage(() => {
      told += 1;
    });
    await loadLanguage("python");
    expect(told).toBe(1);
    expect(highlight("python", "def f(): pass")).not.toBeNull();
    stop();
    await loadLanguage("go");
    expect(told).toBe(1);
  });

  it("draws a fenced block in its language's colours", async () => {
    await loadLanguage("typescript");
    const html = render(fence("ts", "const answer = 42;"));
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html).toContain('<span class="hljs-number">42</span>');
    expect(textOf(html)).toBe("const answer = 42;\n");
  });

  it("keeps the code's own text, markup in it included", async () => {
    await loadLanguage("xml");
    const code = '<script>alert("a & b")</script>';
    const html = render(fence("html", code));
    expect(html).not.toContain("<script>");
    expect(html).toContain("hljs-");
    expect(textOf(html)).toBe(`${code}\n`);
  });

  it("leaves a block plain when it names no language, or one not known", () => {
    for (const language of ["", "brainfuck"]) {
      const html = render(fence(language, "const answer = 42;"));
      expect(html).not.toContain("hljs-");
      expect(textOf(html)).toBe("const answer = 42;\n");
    }
  });

  it("leaves inline code and very long blocks plain", async () => {
    await loadLanguage("typescript");
    expect(render("Use `const` here.")).toBe("<p>Use <code>const</code> here.</p>");
    expect(highlight("typescript", "const a = 1;\n".repeat(10_000))).toBeNull();
  });
});
