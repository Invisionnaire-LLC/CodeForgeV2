/** How one line of a unified diff is coloured. */
export type DiffLineKind = "add" | "del" | "meta" | "same";

/**
 * The kind of each line of a unified diff. The two file lines at the top ("--- a", "+++ b") and
 * hunk headers are notes about the change, not added or removed text, so they stay quiet
 * (decision 211).
 */
export function diffLineKinds(text: string): DiffLineKind[] {
  const lines = text.split("\n");
  const fileLines = (lines[0] ?? "").startsWith("--- ") && (lines[1] ?? "").startsWith("+++ ");
  return lines.map((line, n) => {
    if (fileLines && n < 2) return "meta";
    if (line.startsWith("@@")) return "meta";
    if (line.startsWith("+")) return "add";
    if (line.startsWith("-")) return "del";
    return "same";
  });
}
