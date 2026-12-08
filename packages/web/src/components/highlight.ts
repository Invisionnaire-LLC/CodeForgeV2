import type { LanguageFn } from "highlight.js";
import type { createLowlight } from "lowlight";

type Grammar = () => Promise<{ default: LanguageFn }>;
type Lowlight = ReturnType<typeof createLowlight>;
/** A highlighted block: nested spans carrying `hljs-…` classes, and text. */
export type CodeTree = ReturnType<Lowlight["highlight"]>;

/**
 * The languages a code block can be drawn in. Each grammar is its own chunk, fetched when a
 * reply first uses it, so the entry script carries only this table (decision 235).
 */
const GRAMMARS = new Map<string, Grammar>([
  ["bash", () => import("highlight.js/lib/languages/bash")],
  ["c", () => import("highlight.js/lib/languages/c")],
  ["cpp", () => import("highlight.js/lib/languages/cpp")],
  ["csharp", () => import("highlight.js/lib/languages/csharp")],
  ["css", () => import("highlight.js/lib/languages/css")],
  ["diff", () => import("highlight.js/lib/languages/diff")],
  ["dockerfile", () => import("highlight.js/lib/languages/dockerfile")],
  ["go", () => import("highlight.js/lib/languages/go")],
  ["graphql", () => import("highlight.js/lib/languages/graphql")],
  ["ini", () => import("highlight.js/lib/languages/ini")],
  ["java", () => import("highlight.js/lib/languages/java")],
  ["javascript", () => import("highlight.js/lib/languages/javascript")],
  ["json", () => import("highlight.js/lib/languages/json")],
  ["kotlin", () => import("highlight.js/lib/languages/kotlin")],
  ["lua", () => import("highlight.js/lib/languages/lua")],
  ["markdown", () => import("highlight.js/lib/languages/markdown")],
  ["php", () => import("highlight.js/lib/languages/php")],
  ["python", () => import("highlight.js/lib/languages/python")],
  ["ruby", () => import("highlight.js/lib/languages/ruby")],
  ["rust", () => import("highlight.js/lib/languages/rust")],
  ["sql", () => import("highlight.js/lib/languages/sql")],
  ["swift", () => import("highlight.js/lib/languages/swift")],
  ["typescript", () => import("highlight.js/lib/languages/typescript")],
  ["xml", () => import("highlight.js/lib/languages/xml")],
  ["yaml", () => import("highlight.js/lib/languages/yaml")],
]);

/** Other names agents write after a fence. */
const ALIASES = new Map<string, string>([
  ["sh", "bash"],
  ["shell", "bash"],
  ["zsh", "bash"],
  ["console", "bash"],
  ["h", "c"],
  ["c++", "cpp"],
  ["cc", "cpp"],
  ["hpp", "cpp"],
  ["scss", "css"],
  ["less", "css"],
  ["cs", "csharp"],
  ["c#", "csharp"],
  ["patch", "diff"],
  ["docker", "dockerfile"],
  ["golang", "go"],
  ["gql", "graphql"],
  ["toml", "ini"],
  ["js", "javascript"],
  ["jsx", "javascript"],
  ["mjs", "javascript"],
  ["cjs", "javascript"],
  ["jsonc", "json"],
  ["json5", "json"],
  ["kt", "kotlin"],
  ["md", "markdown"],
  ["py", "python"],
  ["rb", "ruby"],
  ["rs", "rust"],
  ["ts", "typescript"],
  ["tsx", "typescript"],
  ["html", "xml"],
  ["svg", "xml"],
  ["vue", "xml"],
  ["svelte", "xml"],
  ["yml", "yaml"],
]);

/** Past this a block stays plain: highlighting it would hold the page for no one's benefit. */
const LONGEST = 100_000;

/** The grammar a fence's language name stands for, or null where there is none. */
export function languageFor(name: string): string | null {
  const key = name.toLowerCase();
  const language = ALIASES.get(key) ?? key;
  return GRAMMARS.has(language) ? language : null;
}

let lowlight: Lowlight | null = null;
const loading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let loaded = 0;

/** How many grammars are loaded; changes when `highlight` can answer for one more. */
export const languagesLoaded = () => loaded;

/** Calls `listener` each time a grammar has loaded. Returns a stop. */
export function onLanguage(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Fetches the highlighter and one grammar, once. A failed fetch leaves the block plain. */
export function loadLanguage(language: string): Promise<void> {
  const known = loading.get(language);
  if (known) return known;
  const grammar = GRAMMARS.get(language);
  if (!grammar) return Promise.resolve();
  const load = Promise.all([import("./lowlight.ts"), grammar()])
    .then(([core, module]) => {
      lowlight ??= core.createLowlight();
      lowlight.register(language, module.default);
      loaded += 1;
      for (const listener of listeners) listener();
    })
    .catch(() => {
      loading.delete(language);
    });
  loading.set(language, load);
  return load;
}

/** The code as highlighted spans, or null while its grammar is not loaded or it is too long. */
export function highlight(language: string, code: string): CodeTree | null {
  if (!lowlight?.registered(language) || code.length > LONGEST) return null;
  return lowlight.highlight(language, code);
}
