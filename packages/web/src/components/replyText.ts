import type { ItemView } from "@codeforge/contracts";

/**
 * Everything the agent wrote in one run, as the text to copy: its messages in order with a blank
 * line between them. Tool rows, reasoning and a subagent's own messages are left out
 * (decision 212).
 */
export function replyText(
  items: readonly Pick<ItemView, "id" | "kind" | "sequence" | "parentItemId">[],
  text: (id: ItemView["id"]) => string,
): string {
  return items
    .filter((item) => item.kind === "assistant-text" && (item.parentItemId ?? null) === null)
    .sort((a, b) => a.sequence - b.sequence)
    .map((item) => text(item.id).trim())
    .filter((part) => part.length > 0)
    .join("\n\n");
}
