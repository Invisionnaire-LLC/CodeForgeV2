import { BUILTIN_THEME_IDS } from "@codeforge/contracts";

/** An id made from a theme's name (10, themes). */
export const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "theme";

/**
 * The id a theme is saved under: its own when it is edited, else one made from its name that no
 * built-in or other installed theme has.
 */
export function themeIdFor(name: string, keep: string | null, taken: readonly string[]): string {
  if (keep) return keep;
  const used = new Set<string>([...BUILTIN_THEME_IDS, ...taken]);
  const root = slug(name);
  let id = root;
  for (let n = 2; used.has(id); n += 1) id = `${root}-${n}`;
  return id;
}
