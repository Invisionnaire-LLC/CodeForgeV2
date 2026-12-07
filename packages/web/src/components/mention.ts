/** The `@` word being typed: where its `@` is, and what follows it up to the caret. */
export interface Mention {
  start: number;
  query: string;
}

/** A file or folder offered for a mention, by its path from the thread's folder. */
export interface MentionFile {
  path: string;
  dir: boolean;
}

/**
 * The mention the caret is in, if any: an `@` at the start of the text or after a space, and the
 * unbroken word typed after it (decision 210). An `@` inside a word, as in an email address, is
 * not one.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  const match = /(?:^|\s)@([^\s@"]*)$/.exec(text.slice(0, caret));
  if (!match) return null;
  const query = match[1] ?? "";
  return { start: caret - query.length - 1, query };
}

/**
 * The text with the picked file in place of the word being typed, and where the caret goes. A
 * file is followed by a space, ready for the next word; a folder ends in a slash and stays open,
 * to keep typing inside it. A path with a space in it is quoted.
 */
export function insertMention(
  text: string,
  mention: Mention,
  caret: number,
  file: MentionFile,
): { text: string; caret: number } {
  const path = file.dir ? `${file.path}/` : file.path;
  const word = /\s/.test(path) ? `@"${path}"` : `@${path}`;
  const before = text.slice(0, mention.start);
  const after = text.slice(caret);
  if (file.dir) return { text: before + word + after, caret: before.length + word.length };
  const spaced = /^\s/.test(after) ? after : ` ${after}`;
  return { text: before + word + spaced, caret: before.length + word.length + 1 };
}
