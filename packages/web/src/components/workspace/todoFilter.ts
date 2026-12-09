import type { TodoItem, TodoSection } from "@codeforge/contracts";

/**
 * The to-do list narrowed to a search (decision 262). Every word of the query must appear in an
 * item's text, in any case and order. A section whose heading matches keeps all its items; in
 * the others a matching item keeps the items it is nested under, so it is read in its place.
 * Sections left with no items drop out. An empty query keeps the list as it is.
 */
export function filterTodo(sections: TodoSection[], query: string): TodoSection[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return sections;
  const matches = (text: string) => {
    const lower = text.toLowerCase();
    return words.every((word) => lower.includes(word));
  };
  const kept: TodoSection[] = [];
  for (const section of sections) {
    if (section.title !== null && matches(section.title)) {
      if (section.items.length > 0) kept.push(section);
      continue;
    }
    const keep = new Set<TodoItem>();
    section.items.forEach((item, index) => {
      if (!matches(item.text)) return;
      keep.add(item);
      // Walk up to the items it is nested under.
      let depth = item.depth;
      for (let up = index - 1; up >= 0 && depth > 0; up--) {
        const above = section.items[up] as TodoItem;
        if (above.depth < depth) {
          keep.add(above);
          depth = above.depth;
        }
      }
    });
    if (keep.size > 0) kept.push({ ...section, items: section.items.filter((i) => keep.has(i)) });
  }
  return kept;
}
