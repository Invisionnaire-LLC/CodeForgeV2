import { describe, expect, it } from "vitest";
import { findLinks } from "./terminalLinks.ts";

const at = (text: string, part: string) => ({ start: text.indexOf(part), length: part.length });

describe("terminal links (07)", () => {
  it("finds URLs without trailing punctuation, and file:line paths", () => {
    const text =
      "see https://example.com/docs). Error in src/app/main.ts:42:7 and C:\\work\\a.test.ts:3";
    expect(findLinks(text)).toEqual([
      { ...at(text, "https://example.com/docs"), kind: "url", target: "https://example.com/docs" },
      { ...at(text, "src/app/main.ts:42:7"), kind: "file", target: "src/app/main.ts", line: 42 },
      {
        ...at(text, "C:\\work\\a.test.ts:3"),
        kind: "file",
        target: "C:\\work\\a.test.ts",
        line: 3,
      },
    ]);
  });

  it("ignores times, versions and URLs' own ports", () => {
    const text = "at 12:30, v1.2:3? http://localhost:4319/x";
    expect(findLinks(text)).toEqual([
      { ...at(text, "http://localhost:4319/x"), kind: "url", target: "http://localhost:4319/x" },
    ]);
  });
});
