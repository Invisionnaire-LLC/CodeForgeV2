import type { createLowlight } from "lowlight";
import type { GRAMMARS } from "./highlightEngine.ts";

type Lowlight = ReturnType<typeof createLowlight>;
type Language = keyof typeof GRAMMARS;
/** A highlighted block: nested spans carrying `hljs-…` classes, and text. */
export type CodeTree = ReturnType<Lowlight["highlight"]>;

/**
 * The languages a code block can be drawn in. The highlighter and their grammars are one lazy
 * chunk (`highlightEngine.ts`), so the entry script carries only these names (decision 235).
 */
const LANGUAGES: ReadonlySet<string> = new Set([
  "bash",
  "c",
  "cpp",
  "csharp",
  "css",
  "diff",
  "dockerfile",
  "go",
  "graphql",
  "ini",
  "java",
  "javascript",
  "json",
  "kotlin",
  "lua",
  "markdown",
  "php",
  "python",
  "ruby",
  "rust",
  "sql",
  "swift",
  "typescript",
  "xml",
  "yaml",
] satisfies Language[]);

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
  return LANGUAGES.has(language) ? language : null;
}

let lowlight: Lowlight | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Whether `highlight` can answer yet. */
export const highlighterLoaded = () => lowlight !== null;

/** Calls `listener` when the highlighter has loaded. Returns a stop. */
export function onHighlighter(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** Fetches the highlighter, once. A failed fetch leaves code plain and is tried again later. */
export function loadHighlighter(): Promise<void> {
  loading ??= import("./highlightEngine.ts")
    .then((engine) => {
      lowlight = engine.createLowlight(engine.GRAMMARS);
      for (const listener of listeners) listener();
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

/** The code as highlighted spans, or null while the highlighter is not loaded or it is too long. */
export function highlight(language: string, code: string): CodeTree | null {
  if (!lowlight?.registered(language) || code.length > LONGEST) return null;
  return lowlight.highlight(language, code);
}
