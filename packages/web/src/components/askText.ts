import { create } from "zustand";

export interface TextQuestion {
  title: string;
  /** Left out where the title says it all. */
  label?: string;
  /** What the field starts with, selected. */
  value: string;
}

interface AskTextState {
  asked: (TextQuestion & { answer(text: string | null): void }) | null;
}

export const useAskText = create<AskTextState>(() => ({ asked: null }));

/**
 * Asks for a line of text in a window of the app: the trimmed text, or null when it is cancelled
 * or left empty. It stands in for `window.prompt`, which the desktop app does not have
 * (decision 349).
 */
export function askText(question: TextQuestion): Promise<string | null> {
  useAskText.getState().asked?.answer(null);
  return new Promise((resolve) => {
    useAskText.setState({
      asked: {
        ...question,
        answer: (text) => {
          useAskText.setState({ asked: null });
          resolve(text?.trim() || null);
        },
      },
    });
  });
}
