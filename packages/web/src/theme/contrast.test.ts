import type { ThemeTokens } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { CYBER, DARK, LIGHT } from "./builtin.ts";
import { contrast, parseColor } from "./colors.ts";

/** Pairs the UI draws text or controls with, and the WCAG ratio each needs (10, a11y). */
const PAIRS: [keyof ThemeTokens, keyof ThemeTokens, number][] = [
  ["text", "card", 4.5],
  ["text", "bg", 4.5],
  ["text", "hover", 4.5],
  ["text", "active", 4.5],
  ["text", "user-bubble", 4.5],
  ["text-muted", "card", 4.5],
  ["text-muted", "bg", 4.5],
  ["accent-text", "accent", 4.5],
  ["accent", "card", 4.5],
  ["danger", "card", 4.5],
  ["danger", "danger-soft", 4.5],
  ["warning", "card", 3],
  ["success", "card", 3],
  ["focus", "card", 3],
  ["idle", "card", 3],
];

const ratio = (tokens: ThemeTokens, a: keyof ThemeTokens, b: keyof ThemeTokens) => {
  const x = parseColor(tokens[a]);
  const y = parseColor(tokens[b]);
  if (!x || !y) throw new Error(`${a} or ${b} is not a color`);
  return contrast(x, y);
};

describe("built-in theme contrast (10, accessibility)", () => {
  for (const [name, tokens] of [
    ["light", LIGHT],
    ["dark", DARK],
    ["cyber", CYBER.dark as ThemeTokens],
  ] as const) {
    it(`${name}: text and controls meet their contrast ratios`, () => {
      const misses = PAIRS.filter(([a, b, min]) => ratio(tokens, a, b) < min).map(
        ([a, b, min]) => `${a}/${b} ${ratio(tokens, a, b).toFixed(2)} < ${min}`,
      );
      expect(misses).toEqual([]);
    });
  }
});
