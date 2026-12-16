import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { noopLogger } from "@codeforge/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findSkills, listSkills, skillHeader, skillsPlugin } from "./skills.ts";

describe("skills on this machine (decision 343)", () => {
  let root: string;
  let claude: string;
  let plugin: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "codeforge-skills-"));
    claude = path.join(root, "claude");
    plugin = path.join(root, "plugin");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function skill(place: string, text: string, changed = 1000) {
    const dir = path.join(claude, "skills", place);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "SKILL.md"), text);
    utimesSync(path.join(dir, "SKILL.md"), changed, changed);
    return dir;
  }
  const read = (name: string) =>
    readFileSync(path.join(plugin, "skills", name, "SKILL.md"), "utf8");

  it("takes every account's skills; the user's own wins, then the newer copy", () => {
    const own = skill("pdf", "own");
    skill("synced/a/pdf", "a", 3000);
    skill("synced/a/docx", "old", 1000);
    const newer = skill("synced/b/docx", "new", 2000);
    const onlyB = skill("synced/b/brief", "b");
    skill("synced/b/.staging/half", "no");
    skill(".trash/gone", "no");
    mkdirSync(path.join(claude, "skills", "notes"));
    expect(Object.fromEntries(findSkills(claude))).toEqual({
      pdf: own,
      docx: newer,
      brief: onlyB,
    });
  });

  it("links them into a plugin and follows later changes", () => {
    skill("pdf", "one");
    const gone = skill("old", "old");
    expect(skillsPlugin(claude, plugin, noopLogger)).toBe(plugin);
    expect(read("pdf")).toBe("one");
    rmSync(gone, { recursive: true });
    skill("synced/a/docx", "two");
    expect(skillsPlugin(claude, plugin, noopLogger)).toBe(plugin);
    expect(readdirSync(path.join(plugin, "skills")).sort()).toEqual(["docx", "pdf"]);
    expect(read("docx")).toBe("two");
  });

  it("gives no plugin without skills, or when it cannot be written", () => {
    expect(skillsPlugin(claude, plugin, noopLogger)).toBeNull();
    skill("pdf", "one");
    const file = path.join(root, "file");
    writeFileSync(file, "");
    expect(skillsPlugin(claude, file, noopLogger)).toBeNull();
  });

  it("lists them by name for the message box, without those for the agent alone (decision 361)", () => {
    skill("pdf", "---\nname: other\ndescription: Reads PDFs\n---\nBody");
    skill("synced/a/docx", "no header");
    skill("inner", "---\ndescription: x\nuser-invocable: false\n---\n");
    expect(listSkills(claude)).toEqual([
      { name: "docx", command: "/skills:docx", description: "" },
      { name: "pdf", command: "/skills:pdf", description: "Reads PDFs" },
    ]);
    expect(listSkills(path.join(root, "none"))).toEqual([]);
  });

  it("reads a header's plain, quoted and folded values", () => {
    const text = [
      "---",
      'name: "pdf"',
      "description: >-",
      "  First line: here",
      "",
      "  second line",
      "short: 'it''s'",
      'long: "say \\"hi\\""',
      "---",
      "description: not this",
    ];
    const expected = {
      name: "pdf",
      description: "First line: here second line",
      short: "it's",
      long: 'say "hi"',
    };
    expect(skillHeader(text.join("\n"))).toEqual(expected);
    expect(skillHeader(text.join("\r\n"))).toEqual(expected);
  });
});
