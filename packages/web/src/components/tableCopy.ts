/** The part of a markdown syntax tree a table is read from: elements and their text. */
export interface TableNode {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: readonly TableNode[];
}

type CellAlign = "left" | "center" | "right" | null;

/** A table's cells as text, the header row first, and each column's alignment. */
export interface TableText {
  rows: string[][];
  align: CellAlign[];
}

function textOf(node: TableNode): string {
  if (node.type === "text") return node.value ?? "";
  if (node.tagName === "br") return " ";
  return (node.children ?? []).map(textOf).join("");
}

function rowsOf(node: TableNode, found: TableNode[]): TableNode[] {
  for (const child of node.children ?? []) {
    if (child.tagName === "tr") found.push(child);
    else if (child.type === "element") rowsOf(child, found);
  }
  return found;
}

function alignOf(cell: TableNode | undefined): CellAlign {
  const value = cell?.properties?.align;
  return value === "left" || value === "center" || value === "right" ? value : null;
}

/** Reads a table out of the tree markdown makes, so it can be copied in another form (decision 303). */
export function tableText(table: TableNode): TableText {
  const rows = rowsOf(table, []).map((row) =>
    (row.children ?? [])
      .filter((cell) => cell.tagName === "th" || cell.tagName === "td")
      .map((cell) => textOf(cell).replace(/\s+/g, " ").trim()),
  );
  const header = rowsOf(table, [])[0]?.children?.filter(
    (c) => c.tagName === "th" || c.tagName === "td",
  );
  const width = Math.max(0, ...rows.map((row) => row.length));
  const align = Array.from({ length: width }, (_, i) => alignOf(header?.[i]));
  return { rows: rows.map((row) => [...row, ...Array(width - row.length).fill("")]), align };
}

const RULE: Record<string, string> = { left: ":---", center: ":---:", right: "---:" };

/** The table as GitHub markdown: a pipe in a cell is escaped so it stays in its cell. */
export function tableMarkdown({ rows, align }: TableText): string {
  const line = (cells: readonly string[]) =>
    `| ${cells.map((c) => c.replace(/\|/g, "\\|")).join(" | ")} |`;
  const [header = [], ...body] = rows;
  const rule = `| ${align.map((a) => (a ? RULE[a] : "---")).join(" | ")} |`;
  return [line(header), rule, ...body.map(line)].join("\n");
}

/** The table as CSV: a cell with a comma, quote or line break is quoted, its quotes doubled. */
export function tableCsv({ rows }: TableText): string {
  const cell = (c: string) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  return rows.map((row) => row.map(cell).join(",")).join("\n");
}

/** The table as tab-separated text, which spreadsheets paste into cells. */
export function tableTsv({ rows }: TableText): string {
  return rows.map((row) => row.map((c) => c.replace(/\t/g, " ")).join("\t")).join("\n");
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The table as HTML, which documents and spreadsheets paste as a real table. */
export function tableHtml({ rows, align }: TableText): string {
  const cell = (tag: "th" | "td", text: string, i: number) => {
    const a = align[i];
    return `<${tag}${a ? ` align="${a}"` : ""}>${escapeHtml(text)}</${tag}>`;
  };
  const [header = [], ...body] = rows;
  const head = `<thead><tr>${header.map((c, i) => cell("th", c, i)).join("")}</tr></thead>`;
  const rest = body.map((row) => `<tr>${row.map((c, i) => cell("td", c, i)).join("")}</tr>`);
  return `<table>${head}<tbody>${rest.join("")}</tbody></table>`;
}
