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
