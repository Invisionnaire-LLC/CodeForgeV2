import { describe, expect, it } from "vitest";
import { parseRowIcons, rowIcon, toolSlot } from "./rowIcons.ts";

describe("row icons (decision 257)", () => {
  it("gives each sort of tool its own slot", () => {
    expect(toolSlot("Read")).toBe("read");
    expect(toolSlot("Edit")).toBe("file");
    expect(toolSlot("Grep")).toBe("search");
    expect(toolSlot("Glob")).toBe("find");
    expect(toolSlot("TodoWrite")).toBe("todo");
    expect(toolSlot("AskUserQuestion")).toBe("question");
    expect(toolSlot("mcp__claude-artifacts__guide")).toBe("mcp");
    expect(toolSlot("github: create_issue")).toBe("mcp");
    expect(toolSlot("View image")).toBe("image");
    expect(toolSlot("Something new")).toBe("tool");
    expect(toolSlot("")).toBe("tool");
  });

  it("keeps only known choices from what the browser saved", () => {
    expect(
      parseRowIcons('{"command":"bot","reasoning":"none","tool":"nope","later":"bot"}'),
    ).toEqual({ command: "bot", reasoning: "none" });
    expect(parseRowIcons("not json")).toEqual({});
    expect(parseRowIcons(null)).toEqual({});
  });

  it("shows the chosen icon, none, or the default", () => {
    expect(rowIcon("command", {})).toBe("terminal");
    expect(rowIcon("command", { command: "bot" })).toBe("bot");
    expect(rowIcon("reasoning", { reasoning: "none" })).toBeNull();
  });
});
