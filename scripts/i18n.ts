/**
 * The message catalog against the code (12, i18n completeness): every key a package names exists,
 * every catalog key is used (literally, or under a prefix built at runtime such as `run.${status}`),
 * and every plural message has an `other` case.
 */
export interface CatalogReport {
  missing: { key: string; where: string }[];
  unused: string[];
  badPlurals: string[];
}

const KEY = /^[a-z][\w-]*(?:\.[\w-]+)+$/;

/** Quoted strings in source that look like catalog keys, and template prefixes such as `run.`. */
function keysIn(source: string): { literals: Set<string>; prefixes: Set<string> } {
  const literals = new Set<string>();
  const prefixes = new Set<string>();
  for (const m of source.matchAll(/["']([a-z][\w-]*(?:\.[\w-]+)+)["']/g)) {
    if (m[1]) literals.add(m[1]);
  }
  for (const m of source.matchAll(/`([a-z][\w-]*(?:\.[\w-]+)*\.)\$\{/g)) {
    if (m[1]) prefixes.add(m[1]);
  }
  return { literals, prefixes };
}

export function checkCatalog(
  catalog: Readonly<Record<string, string>>,
  files: readonly { path: string; source: string; sendsKeys: boolean }[],
): CatalogReport {
  const keys = new Set(Object.keys(catalog));
  const used = new Set<string>();
  const prefixes = new Set<string>();
  const missing: CatalogReport["missing"] = [];
  for (const file of files) {
    const found = keysIn(file.source);
    for (const literal of found.literals) {
      if (keys.has(literal)) used.add(literal);
    }
    for (const prefix of found.prefixes) prefixes.add(prefix);
    // The server sends notice text as catalog keys; each must exist in the client's catalog.
    if (file.sendsKeys) {
      for (const m of file.source.matchAll(/textKey:\s*["']([^"']+)["']/g)) {
        const key = m[1] ?? "";
        if (!keys.has(key)) missing.push({ key, where: file.path });
      }
    }
  }
  const unused = [...keys].filter(
    (key) => !used.has(key) && ![...prefixes].some((prefix) => key.startsWith(prefix)),
  );
  const badPlurals = Object.entries(catalog)
    .filter(([, text]) => text.includes(", plural,") && !/\bother\s*\{/.test(text))
    .map(([key]) => key);
  return { missing, unused: unused.filter((k) => KEY.test(k)).sort(), badPlurals };
}

/** Placeholder names in a message: `{name}` and the variable of `{count, plural, …}`. */
function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)(?=[,}])/g)].map((m) => m[1] ?? ""))].sort();
}

/** Variables a message pluralizes on. */
function pluralVariables(text: string): string[] {
  return [...text.matchAll(/\{(\w+), plural,/g)].map((m) => m[1] ?? "").sort();
}

export interface TranslationReport {
  missing: string[];
  extra: string[];
  /** Keys whose placeholders or plurals differ from the source catalog's. */
  mismatched: { key: string; expected: string[]; found: string[] }[];
  badPlurals: string[];
}

/**
 * A translated catalog against the source one (M8, more languages): the same keys, the same
 * placeholders in each message, plurals on the same variables, each with an `other` case.
 */
export function checkTranslation(
  source: Readonly<Record<string, string>>,
  translation: Readonly<Record<string, string>>,
): TranslationReport {
  const missing = Object.keys(source).filter((key) => !(key in translation));
  const extra = Object.keys(translation).filter((key) => !(key in source));
  const mismatched: TranslationReport["mismatched"] = [];
  const badPlurals: string[] = [];
  for (const [key, text] of Object.entries(translation)) {
    const original = source[key];
    if (original === undefined) continue;
    const expected = [
      ...placeholders(original),
      ...pluralVariables(original).map((v) => `${v}:plural`),
    ];
    const found = [...placeholders(text), ...pluralVariables(text).map((v) => `${v}:plural`)];
    if (expected.join() !== found.join()) mismatched.push({ key, expected, found });
    if (text.includes(", plural,") && !/\bother\s*\{/.test(text)) badPlurals.push(key);
  }
  return { missing, extra, mismatched, badPlurals };
}
