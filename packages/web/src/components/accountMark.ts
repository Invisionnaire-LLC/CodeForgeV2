import type { AccountMark } from "@codeforge/contracts";

const letters = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map(
    (s) => s.segment,
  );
const words = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * The letters an account wears when it has no mark of its own (decision 251): from its own name,
 * the provider's left out, so "Claude Code Personal" is PE. One word gives its first two letters,
 * more give the first letter of the first two. A name with nothing of its own uses all of it.
 */
export function accountLetters(label: string, provider: string): string {
  const own = label.toLowerCase().startsWith(provider.toLowerCase())
    ? label.slice(provider.length)
    : label;
  const found = words(own).length > 0 ? words(own) : words(label);
  const picked =
    found.length === 1
      ? letters(found[0] ?? "").slice(0, 2)
      : found.slice(0, 2).map((w) => letters(w)[0] ?? "");
  return picked.join("").toUpperCase();
}

interface Shown {
  id: string;
  kind: string;
  enabled: boolean;
  accentColor: string | null;
  mark: AccountMark | null;
}

/**
 * Whether the mark sits on the logo: when another turned-on account has the same logo, or the
 * account has a colour or a mark of its own (the earlier CodeForge's rule).
 */
export function markShown(account: Shown, accounts: readonly Shown[]): boolean {
  if (account.mark || account.accentColor) return true;
  return accounts.some((a) => a.id !== account.id && a.enabled && a.kind === account.kind);
}

/** Black or white, whichever has more contrast on a `#rrggbb` colour. */
export function textOn(color: string): string {
  const channel = (at: number) => {
    const value = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return (luminance + 0.05) / 0.05 >= 1.05 / (luminance + 0.05) ? "#000000" : "#ffffff";
}
