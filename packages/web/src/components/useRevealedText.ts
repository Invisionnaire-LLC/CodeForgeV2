import { useEffect, useState } from "react";
import { revealStep, startReveal } from "./streamText.ts";

/**
 * The part of an item's text to draw. Text still streaming is shown a finished piece at a time
 * (decision 230); text that is done is shown whole.
 */
export function useRevealedText(text: string, streaming: boolean): string {
  const [revealed, setRevealed] = useState(() => startReveal(text, performance.now()));
  // Bumped when a wait ends with no new text, so the step below runs again.
  const [woken, setWoken] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `woken` only re-runs the step
  useEffect(() => {
    if (!streaming) return;
    const next = revealStep(revealed, text, performance.now());
    if (next.shown !== revealed.shown) setRevealed({ shown: next.shown, at: next.at });
    if (next.wakeAt === null) return;
    const wait = Math.max(0, next.wakeAt - performance.now());
    const timer = setTimeout(() => setWoken((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [text, streaming, revealed, woken]);
  return streaming ? revealed.shown : text;
}
