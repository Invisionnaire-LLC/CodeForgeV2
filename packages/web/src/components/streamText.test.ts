import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown.tsx";
import { HOLD_MS, PACE_MS, revealStep, splitBlocks, startReveal } from "./streamText.ts";

const html = (text: string, streaming: boolean) =>
  renderToStaticMarkup(createElement(Markdown, { text, streaming })).replace(/>\n+</g, "><");

describe("a streaming reply is parsed block by block (decision 230)", () => {
  it("cuts at blank lines and loses no text", () => {
    const text = "One.\n\nTwo\nstill two.\n\n\nThree";
    expect(splitBlocks(text)).toEqual(["One.\n\n", "Two\nstill two.\n\n\n", "Three"]);
  });

  it("keeps a code fence whole across the blank lines inside it", () => {
    const text = "Before\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter";
    expect(splitBlocks(text)).toEqual([
      "Before\n\n",
      "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\n",
      "After",
    ]);
  });

  it("keeps a list whole: spaced items, and the indented text under an item", () => {
    const text = "Steps:\n- one\n\n- two\n\n  more on two\n\nDone.";
    expect(splitBlocks(text)).toEqual(["Steps:\n- one\n\n- two\n\n  more on two\n\n", "Done."]);
  });

  it("does not cut a reply with link definitions, footnotes or HTML", () => {
    for (const text of [
      "See [a].\n\n[a]: https://x.test",
      "Note[^1].\n\n[^1]: Text",
      "A\n\n<b>\n\nB",
    ])
      expect(splitBlocks(text)).toEqual([text]);
    const code = "A\n\n```html\n<b>bold</b>\n```\n\nB";
    expect(splitBlocks(code)).toEqual(["A\n\n", "```html\n<b>bold</b>\n```\n\n", "B"]);
  });

  it("draws the same page as parsing the whole reply", () => {
    const samples = [
      "# Title\n\nA **bold** line\nwith a break.\n\n- one\n- two\n\n1. first\n\n2. second\n\nEnd.",
      "Intro\n\n```sh\nnpm test\n\nnpm run build\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n> quoted\n\n> again",
      "- item\n\n  ```ts\n  const x = 1;\n\n  const y = 2;\n  ```\n\n- next\n\nAfter the list\n\n---\n\nLast",
      "Open fence\n\n```ts\nconst a = 1;\n\nstill code",
    ];
    for (const text of samples) expect(html(text, true)).toBe(html(text, false));
  });
});

describe("a streaming reply shows a finished piece at a time (decision 230)", () => {
  const shownAt = (text: string) => startReveal(text, 0).shown;

  it("holds the paragraph still being written", () => {
    expect(shownAt("First paragraph.\n\nSecond is not fin")).toBe("First paragraph.\n\n");
    expect(shownAt("Only one, unfinished")).toBe("");
  });

  it("holds an open code fence and shows it once closed", () => {
    expect(shownAt("Run:\n\n```sh\nnpm test\n\nnpm run")).toBe("Run:\n\n");
    expect(shownAt("Run:\n\n```sh\nnpm test\n```\nThen")).toBe("Run:\n\n```sh\nnpm test\n```\n");
  });

  it("shows a list item once the next one has begun", () => {
    expect(shownAt("Steps:\n- one\n- tw")).toBe("Steps:\n- one\n");
    expect(shownAt("Steps:\n- one\n-")).toBe("Steps:\n");
  });

  it("holds a heading until what it heads has arrived", () => {
    expect(shownAt("Intro.\n\n## Next\n\n")).toBe("Intro.\n\n");
    expect(shownAt("Intro.\n\n## Next\n\nBody.\n\n")).toBe("Intro.\n\n## Next\n\nBody.\n\n");
  });

  it("shows the first finished piece at once, then at most one every 400 ms", () => {
    const start = startReveal("", 1000);
    const first = revealStep(start, "One.\n\n", 1000);
    expect(first.shown).toBe("One.\n\n");
    const early = revealStep(first, "One.\n\nTwo.\n\n", 1100);
    expect(early.shown).toBe("One.\n\n");
    expect(early.wakeAt).toBe(1000 + PACE_MS);
    const due = revealStep(early, "One.\n\nTwo.\n\n", 1000 + PACE_MS);
    expect(due.shown).toBe("One.\n\nTwo.\n\n");
    expect(due.wakeAt).toBeNull();
  });

  it("never holds text longer than 800 ms: finished lines, else finished sentences, else all", () => {
    const start = { shown: "", at: 0 };
    const waiting = revealStep(start, "line one\nline tw", 500);
    expect(waiting.shown).toBe("");
    expect(waiting.wakeAt).toBe(HOLD_MS);
    expect(revealStep(start, "line one\nline tw", HOLD_MS).shown).toBe("line one\n");
    expect(revealStep(start, "A sentence. And half of", HOLD_MS).shown).toBe("A sentence. ");
    expect(revealStep(start, "no end in sight", HOLD_MS).shown).toBe("no end in sight");
  });

  it("starts over from the finished pieces when the text is rewritten", () => {
    const next = revealStep({ shown: "Old text.\n\n", at: 0 }, "New.\n\nMore", 10);
    expect(next.shown).toBe("New.\n\n");
    expect(next.at).toBe(10);
  });
});
