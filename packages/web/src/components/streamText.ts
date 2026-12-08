/** A streaming reply shows a finished piece at most this often. */
export const PACE_MS = 400;
/** Text that has reached no finished piece is shown anyway after this long. */
export const HOLD_MS = 800;

// A fence may open at any indentation (inside a list); a backtick fence's info has no backtick.
const FENCE = /^( *)(`{3,}(?!.*`)|~{3,})/;
const BLANK = /^[ \t]*$/;
const LIST_ITEM = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/;
/** A line that is a list item to the parser, a bare marker included. */
const LIST_MARKER = /^[ \t]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** A list item's marker and the first character after it, on the line still being written. */
const LIST_ITEM_BEGUN = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\S/;
const HEADING = /^#{1,6}(?:[ \t]|$)/;
/** A heading, or a line that is all bold: a title that should not sit alone above nothing. */
const TITLE = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|\*\*(?:[^*]|\*(?!\*))+\*\*:?$)/;
/** A line whose meaning reaches across the whole reply: a link or footnote definition, HTML. */
const WHOLE_REPLY = /^ {0,3}(?:\[[^\]]+\]:|<)/;
const SENTENCE_END = /[.!?:;]["')\]*_`]*\s+/g;

interface Fence {
  marker: string;
  indent: number;
}

/** The fence open after `line`, given the one open before it. */
function fenceAfter(open: Fence | null, line: string): Fence | null {
  const match = FENCE.exec(line);
  if (!match) return open;
  const indent = (match[1] ?? "").length;
  const marker = match[2] ?? "";
  if (open === null) return { marker, indent };
  const closes =
    marker[0] === open.marker[0] &&
    marker.length >= open.marker.length &&
    indent <= open.indent + 3 &&
    line.trimEnd().length === indent + marker.length;
  return closes ? null : open;
}

/**
 * Cuts a reply into pieces that parse on their own, so a streaming reply re-parses only its
 * last one. A cut is made after a blank line, outside code fences, where the next line starts
 * at the margin and does not carry a list on. Joined, the pieces are the text. A reply with a
 * link definition, a footnote or HTML outside its code is left whole.
 */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  let blockStart = 0;
  let lineStart = 0;
  let fence: Fence | null = null;
  let afterBlank = false;
  let inList = false;
  for (const line of text.split("\n")) {
    if (fence === null && BLANK.test(line)) {
      afterBlank = true;
    } else {
      if (fence === null) {
        if (WHOLE_REPLY.test(line)) return [text];
        const item = LIST_MARKER.test(line);
        if (afterBlank && !/^[ \t]/.test(line) && !(inList && item)) {
          blocks.push(text.slice(blockStart, lineStart));
          blockStart = lineStart;
          inList = false;
        }
        inList ||= item;
      }
      afterBlank = false;
      fence = fenceAfter(fence, line);
    }
    lineStart += line.length + 1;
  }
  blocks.push(text.slice(blockStart));
  return blocks;
}

/**
 * How much of a streaming reply is finished: up to the last blank line or closed code fence,
 * or the start of the list item or heading being written. A title waits for what follows it.
 */
function finishedEnd(text: string): number {
  let end = 0;
  let lineStart = 0;
  let fence: Fence | null = null;
  let titleWaiting = false;
  for (;;) {
    const newline = text.indexOf("\n", lineStart);
    if (newline === -1) break;
    const line = text.slice(lineStart, newline).trimEnd();
    const quiet = fence === null && lineStart > 0 && !titleWaiting;
    if (quiet && LIST_ITEM.test(line)) end = lineStart;
    const next = fenceAfter(fence, line);
    if (next !== fence) {
      if (next === null) end = newline + 1;
      else titleWaiting = false;
    } else if (fence === null && BLANK.test(line)) {
      if (quiet) end = newline + 1;
    } else if (fence === null) {
      if (quiet && HEADING.test(line)) end = lineStart;
      titleWaiting = TITLE.test(line);
    }
    fence = next;
    lineStart = newline + 1;
  }
  const begun = fence === null && lineStart > 0 && !titleWaiting;
  return begun && LIST_ITEM_BEGUN.test(text.slice(lineStart)) ? lineStart : end;
}

/** Where held text is cut once it has waited long enough: a line end, else a sentence end. */
function heldEnd(text: string, from: number): number {
  const line = text.lastIndexOf("\n") + 1;
  if (line > from) return line;
  let sentence = 0;
  SENTENCE_END.lastIndex = from;
  for (let m = SENTENCE_END.exec(text); m; m = SENTENCE_END.exec(text)) {
    sentence = m.index + m[0].length;
  }
  return sentence > from ? sentence : text.length;
}

export interface Revealed {
  /** The part of the reply on screen. */
  shown: string;
  /** When it last grew. */
  at: number;
}

/** What to show of a reply first seen at `now`: its finished pieces, the next one unpaced. */
export function startReveal(text: string, now: number): Revealed {
  return { shown: text.slice(0, finishedEnd(text)), at: now - PACE_MS };
}

/**
 * What to show of a streaming reply at `now`, and when to look again if no text arrives
 * before then. Finished pieces show at most every `PACE_MS`; text held for `HOLD_MS` shows
 * up to its last line or sentence.
 */
export function revealStep(
  prev: Revealed,
  text: string,
  now: number,
): Revealed & { wakeAt: number | null } {
  const grown = (end: number) => ({
    shown: text.slice(0, end),
    at: now,
    wakeAt: end < text.length ? now + PACE_MS : null,
  });
  if (!text.startsWith(prev.shown)) return grown(finishedEnd(text));
  if (text.length === prev.shown.length) return { ...prev, wakeAt: null };
  const waited = now - prev.at;
  if (waited < PACE_MS) return { ...prev, wakeAt: prev.at + PACE_MS };
  const finished = finishedEnd(text);
  if (finished > prev.shown.length) return grown(finished);
  if (waited >= HOLD_MS) return grown(heldEnd(text, prev.shown.length));
  return { ...prev, wakeAt: prev.at + HOLD_MS };
}
