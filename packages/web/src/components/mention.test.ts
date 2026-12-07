import { describe, expect, it } from "vitest";
import { insertMention, mentionAt } from "./mention.ts";

describe("file mentions in the composer (decision 210)", () => {
  it("finds the @ word the caret is in", () => {
    expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionAt("look at @to", 11)).toEqual({ start: 8, query: "to" });
    expect(mentionAt("one\n@src/ma", 11)).toEqual({ start: 4, query: "src/ma" });
    // Text after the caret is not part of the word being typed.
    expect(mentionAt("see @todo later", 8)).toEqual({ start: 4, query: "tod" });
  });

  it("ignores an @ inside a word, a finished mention and plain text", () => {
    expect(mentionAt("mail me@example.com", 19)).toBeNull();
    expect(mentionAt("look at @todo.md now", 20)).toBeNull();
    expect(mentionAt("nothing here", 12)).toBeNull();
    expect(mentionAt("a @ b", 4)).toBeNull();
  });

  it("puts the file in place of the word, with a space after it", () => {
    const text = "look at @to please";
    const mention = mentionAt(text, 11);
    expect(mention).not.toBeNull();
    if (!mention) return;
    expect(insertMention(text, mention, 11, { path: "TODO.md", dir: false })).toEqual({
      text: "look at @TODO.md please",
      caret: 17,
    });
    expect(
      insertMention("@to", { start: 0, query: "to" }, 3, { path: "TODO.md", dir: false }),
    ).toEqual({ text: "@TODO.md ", caret: 9 });
  });

  it("leaves a folder open to keep typing inside it", () => {
    expect(insertMention("@sr", { start: 0, query: "sr" }, 3, { path: "src", dir: true })).toEqual({
      text: "@src/",
      caret: 5,
    });
  });

  it("quotes a path with a space in it", () => {
    expect(
      insertMention("@my", { start: 0, query: "my" }, 3, { path: "my notes/a b.md", dir: false }),
    ).toEqual({ text: '@"my notes/a b.md" ', caret: 19 });
  });
});
