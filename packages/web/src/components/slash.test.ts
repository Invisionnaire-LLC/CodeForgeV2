import { isSlashCommand } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { insertSkill, matchSkills, slashAt } from "./slash.ts";

const skill = (name: string) => ({ name, command: `/skills:${name}`, description: "" });

describe("skills in the composer (decision 361)", () => {
  it("finds the / word that starts the message", () => {
    expect(slashAt("/", 1)).toEqual({ start: 0, query: "" });
    expect(slashAt("/pd", 3)).toEqual({ start: 0, query: "pd" });
    expect(slashAt("\n/skills:p", 10)).toEqual({ start: 1, query: "skills:p" });
  });

  it("ignores a / later on, a path and a finished word", () => {
    expect(slashAt("and/or", 6)).toBeNull();
    expect(slashAt("see /pdf", 8)).toBeNull();
    expect(slashAt("/usr/bin", 8)).toBeNull();
    expect(slashAt("/pdf now", 8)).toBeNull();
  });

  it("puts names that start with the word first", () => {
    const skills = [skill("mdar-property-brief"), skill("pdf"), skill("property")];
    const names = (query: string) => matchSkills(skills, query).map((s) => s.name);
    expect(names("")).toEqual(["mdar-property-brief", "pdf", "property"]);
    expect(names("Prop")).toEqual(["property", "mdar-property-brief"]);
    expect(names("skills:pd")).toEqual(["pdf"]);
    expect(names("nothing")).toEqual([]);
  });

  it("writes the command the agent runs, and keeps the rest of the message", () => {
    const at = { start: 0, query: "pd" };
    expect(insertSkill("/pd", at, 3, skill("pdf"))).toEqual({ text: "/skills:pdf ", caret: 12 });
    expect(insertSkill("/pdx merge these", at, 3, skill("pdf"))).toEqual({
      text: "/skills:pdf merge these",
      caret: 12,
    });
    expect(isSlashCommand(insertSkill("/pd", at, 3, skill("pdf")).text)).toBe(true);
  });
});
