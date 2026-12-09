/**
 * What the user has chosen for one question: the options picked, and what they typed instead.
 * The options are kept as a list and joined only when the answer is sent, so a label with a
 * comma in it stays one option (decision 243).
 */
export interface AskPick {
  readonly picked: readonly string[];
  readonly other: string;
}

export const NO_PICK: AskPick = { picked: [], other: "" };

/** A question with one answer takes the option in place of what was there; several toggle it. */
export function pickOption(pick: AskPick, label: string, multi: boolean): AskPick {
  if (!multi) return { picked: [label], other: "" };
  return {
    picked: pick.picked.includes(label)
      ? pick.picked.filter((l) => l !== label)
      : [...pick.picked, label],
    other: pick.other,
  };
}

/** Typed text is the answer to a question with one answer, and one more answer to several. */
export function typeOther(pick: AskPick, text: string, multi: boolean): AskPick {
  return { picked: multi ? pick.picked : [], other: text };
}

/** The answer as the agent receives it; empty while nothing is picked or typed. */
export function answerText(pick: AskPick): string {
  return [...pick.picked, pick.other.trim()].filter(Boolean).join(", ");
}
