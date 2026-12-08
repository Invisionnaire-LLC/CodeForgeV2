import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown.tsx";

const DIAGRAM = "```mermaid\nflowchart LR\n  A --> B\n```";
const render = (text: string, streaming = false) =>
  renderToStaticMarkup(createElement(Markdown, { text, streaming }));

describe("mermaid blocks are drawn as diagrams (decision 236)", () => {
  it("gives a finished mermaid block a place for its diagram, not a code block", () => {
    const html = render(DIAGRAM);
    expect(html).toContain('class="diagram"');
    expect(html).not.toContain("<pre>");
  });

  it("shows the block being written as code, and draws it once more text follows", () => {
    const writing = render("Here it is:\n\n```mermaid\nflowchart LR\n  A --> B", true);
    expect(writing).not.toContain('class="diagram"');
    expect(writing).toContain("flowchart LR");
    const followed = render(`${DIAGRAM}\n\nThat is the flow.`, true);
    expect(followed).toContain('class="diagram"');
  });

  it("leaves other languages as code", () => {
    expect(render("```text\nflowchart LR\n```")).not.toContain('class="diagram"');
  });
});
