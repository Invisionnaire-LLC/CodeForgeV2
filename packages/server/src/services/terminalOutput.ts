/** What an agent gets of a run command's output at most: the end, where results and errors are. */
const OUTPUT_LIMIT = 20_000;

// The body stops at the next ESC or BEL and the end is optional, so a match never backtracks.
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences are the point
const OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences are the point
const CSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: terminal escape sequences are the point
const OTHER_ESCAPE = /\x1b(?:[()*+][0-9A-Za-z]|[@-Z\\-_]|.)?/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: what is left of control characters
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f]/g;

/** A backspace takes back the character before it on its line. */
function applyBackspaces(text: string): string {
  if (!text.includes("\b")) return text;
  const out: string[] = [];
  for (const ch of text) {
    if (ch !== "\b") out.push(ch);
    else if (out.length > 0 && out[out.length - 1] !== "\n") out.pop();
  }
  return out.join("");
}

/** One line as it was left on screen: a carriage return starts it over (progress bars). */
function settledLine(line: string): string {
  const parts = line.split("\r").filter((part) => part !== "");
  return (parts.at(-1) ?? "").trimEnd();
}

/**
 * A terminal's output as plain text for an agent (decision 308): colours, cursor moves and titles
 * taken out, progress lines as they ended, and only the last 20,000 characters kept.
 */
export function cleanTerminalOutput(raw: string, limit = OUTPUT_LIMIT): string {
  // Only the end is kept, so only the end is cleaned: room for escapes, then the limit applies.
  const recent = raw.length > limit * 4 ? raw.slice(raw.length - limit * 4) : raw;
  const text = applyBackspaces(recent.replace(OSC, "").replace(CSI, "").replace(OTHER_ESCAPE, ""))
    .replace(/\r+\n/g, "\n")
    .split("\n")
    .map(settledLine)
    .join("\n")
    .replace(CONTROL, "")
    .replace(/^\n+|\n+$/g, "");
  if (text.length <= limit) return text;
  const tail = text.slice(text.length - limit);
  const start = tail.indexOf("\n");
  const kept = start >= 0 && start < tail.length - 1 ? tail.slice(start + 1) : tail;
  return `[earlier output left out]\n${kept}`;
}
