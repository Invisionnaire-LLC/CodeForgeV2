export interface TerminalLink {
  /** 0-based column where the link starts, and its length, in the line's text. */
  start: number;
  length: number;
  kind: "url" | "file";
  /** The URL, or the file's path as printed. */
  target: string;
  line?: number;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>`]+/g;
// A relative or absolute path whose extension starts with a letter, then :line (and :column).
const FILE_PATTERN =
  /(?<![\w/\\.-])((?:[A-Za-z]:[\\/])?(?:[\w.@-]+[\\/])*[\w@-][\w.@-]*\.[A-Za-z][A-Za-z0-9]*):(\d+)(?::\d+)?/g;

/** Links in one line of terminal output (07: link detection is client-side). */
export function findLinks(text: string): TerminalLink[] {
  const links: TerminalLink[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    // Closing punctuation after a URL usually belongs to the sentence.
    const url = match[0].replace(/[).,;:!?\]]+$/, "");
    links.push({ start: match.index ?? 0, length: url.length, kind: "url", target: url });
  }
  for (const match of text.matchAll(FILE_PATTERN)) {
    const start = match.index ?? 0;
    if (links.some((l) => start >= l.start && start < l.start + l.length)) continue;
    links.push({
      start,
      length: match[0].length,
      kind: "file",
      target: match[1] ?? "",
      line: Number(match[2]),
    });
  }
  return links.sort((a, b) => a.start - b.start);
}
