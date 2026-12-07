import type { ItemView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { replyText } from "./replyText.ts";

type Part = Pick<ItemView, "id" | "kind" | "sequence" | "parentItemId">;
const part = (id: string, kind: string, sequence: number, parent: string | null = null) =>
  ({ id, kind, sequence, parentItemId: parent }) as unknown as Part;

const texts: Record<string, string> = {
  a: "First part.\n",
  b: "ls -la",
  c: "  Second part.",
  d: "From the subagent.",
  e: "",
};
const text = (id: string) => texts[id] ?? "";

describe("replyText", () => {
  it("joins the agent's messages in order with a blank line between them", () => {
    const items = [part("c", "assistant-text", 3), part("a", "assistant-text", 1)];
    expect(replyText(items, text)).toBe("First part.\n\nSecond part.");
  });

  it("leaves out tool rows, empty messages and a subagent's own messages", () => {
    const items = [
      part("a", "assistant-text", 1),
      part("b", "command", 2),
      part("d", "assistant-text", 3, "sub"),
      part("e", "assistant-text", 4),
    ];
    expect(replyText(items, text)).toBe("First part.");
  });

  it("is empty when the agent wrote nothing", () => {
    expect(replyText([part("b", "command", 1)], text)).toBe("");
  });
});
