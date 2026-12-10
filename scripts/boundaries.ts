import path from "node:path";

interface PackageRule {
  /** Workspace packages (by folder name) this package may depend on. */
  allowed: readonly string[];
  /** Pure packages may not import Node built-ins; I/O reaches them through injected interfaces. */
  pure: boolean;
}

/** Dependency direction from 02-architecture. One-way; anything unlisted is a violation. */
const packageRules: Readonly<Record<string, PackageRule>> = {
  contracts: { allowed: [], pure: true },
  shared: { allowed: ["contracts"], pure: true },
  core: { allowed: ["contracts", "shared"], pure: true },
  "providers-claude": { allowed: ["contracts", "shared", "core"], pure: true },
  "providers-codex": { allowed: ["contracts", "shared", "core"], pure: true },
  "providers-acp": { allowed: ["contracts", "shared", "core"], pure: true },
  server: {
    allowed: [
      "contracts",
      "shared",
      "core",
      "providers-claude",
      "providers-codex",
      "providers-acp",
    ],
    pure: false,
  },
  "client-runtime": { allowed: ["contracts", "shared"], pure: true },
  web: { allowed: ["client-runtime", "contracts"], pure: true },
  desktop: { allowed: ["web", "server"], pure: false },
  /** Integration and end-to-end tests: drive the real server through the real client. */
  e2e: {
    allowed: ["contracts", "shared", "core", "server", "client-runtime"],
    pure: false,
  },
};

const SCOPE = "@codeforge/";

export interface Violation {
  pkg: string;
  where: string;
  message: string;
}

export function checkManifest(
  pkg: string,
  manifest: {
    name?: string;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  },
): Violation[] {
  const rule = packageRules[pkg];
  if (!rule) {
    return [
      { pkg, where: "package.json", message: "unknown package; add it to scripts/boundaries.ts" },
    ];
  }
  const out: Violation[] = [];
  if (manifest.name !== `${SCOPE}${pkg}`) {
    out.push({ pkg, where: "package.json", message: `name must be ${SCOPE}${pkg}` });
  }
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  for (const dep of Object.keys(deps)) {
    if (!dep.startsWith(SCOPE)) continue;
    const target = dep.slice(SCOPE.length);
    if (!rule.allowed.includes(target)) {
      out.push({ pkg, where: "package.json", message: `may not depend on ${dep}` });
    }
  }
  return out;
}

/** Packages bundled into the web client. */
const CLIENT_PACKAGES = new Set(["contracts", "core", "client-runtime", "web"]);

const IMPORT_PATTERN =
  /(?:import|export)\s[^'"]*?from\s*["']([^"']+)["']|import\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

export function extractImports(source: string): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier) found.push(specifier);
  }
  return found;
}

/**
 * @param file path of the importing file relative to the package root, with forward slashes
 * @param builtins Node built-in module names (without the `node:` prefix)
 */
export function checkImport(
  pkg: string,
  file: string,
  specifier: string,
  builtins: ReadonlySet<string>,
): Violation | null {
  const rule = packageRules[pkg];
  if (!rule) return null;
  const where = file;

  if (specifier.startsWith(SCOPE)) {
    const target = specifier.slice(SCOPE.length).split("/")[0] ?? "";
    if (target !== pkg && !rule.allowed.includes(target)) {
      return { pkg, where, message: `may not import ${specifier}` };
    }
    return null;
  }

  if (specifier.startsWith(".")) {
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
    if (resolved.startsWith("../")) {
      return { pkg, where, message: `relative import ${specifier} leaves the package` };
    }
    return null;
  }

  const bare = specifier.startsWith("node:") ? specifier.slice(5) : specifier;
  const root = bare.split("/")[0] ?? bare;
  // Code that reaches the browser uses zod/mini: one import of classic zod brings ~18 KB back
  // into the web client's entry script (decision 273).
  if (CLIENT_PACKAGES.has(pkg) && root === "zod" && specifier !== "zod/mini") {
    return { pkg, where, message: `client code imports zod from "zod/mini", not ${specifier}` };
  }
  if (rule.pure && (specifier.startsWith("node:") || builtins.has(root))) {
    return { pkg, where, message: `pure package may not import ${specifier}` };
  }
  return null;
}

/**
 * User-facing text written straight into UI markup instead of the i18n catalog (12, rule 4):
 * JSX text with words in it, and words in `title`, `aria-label`, `placeholder`, `alt` or `label`
 * attributes. Symbols and punctuation (×, ←, ▾) are fine; so is a line marked `i18n-ignore`.
 */
export function findUiLiterals(source: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const words = /[A-Za-z]{2,}/;
  source.split("\n").forEach((line, index) => {
    if (line.includes("i18n-ignore") || /^\s*(\/\/|\*|\/\*)/.test(line)) return;
    for (const match of line.matchAll(/>([^<>{}`]*)<(\/?)/g)) {
      const text = (match[1] ?? "").trim();
      const closing = match[2] === "/";
      // Markup text sits before a closing tag or reads like prose; generics (`Promise<`) and
      // comparisons (`a > b.c <`) do neither.
      if (!text || !words.test(text) || /[=&|;()]/.test(text)) continue;
      if (closing || (text.includes(" ") && !/^[\w.]+$/.test(text))) {
        found.push({ line: index + 1, text });
      }
    }
    for (const match of line.matchAll(/\b(?:title|aria-label|placeholder|alt|label)="([^"]*)"/g)) {
      const text = match[1] ?? "";
      if (words.test(text)) found.push({ line: index + 1, text });
    }
    // JSX text on a line of its own, between tags on the lines around it.
    const bare = line.trim();
    if (
      bare &&
      words.test(bare) &&
      !/[<>{}=;()[\]`'"]/.test(bare) &&
      !/^(?:import|export|const|let|return|if|else|function|case|default|type|interface)\b/.test(
        bare,
      ) &&
      /^[A-Z][^.]*[a-z]/.test(bare) &&
      bare.includes(" ") &&
      !bare.endsWith(",")
    ) {
      found.push({ line: index + 1, text: bare });
    }
  });
  return found;
}
