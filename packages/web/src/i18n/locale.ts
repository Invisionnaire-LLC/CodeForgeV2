import type { MessageKey } from "./en.ts";
import { setCatalog } from "./t.ts";

/** Languages with a complete catalog (M8). English is built in; the others load on demand. */
export const LANGUAGES = ["en", "es"] as const;
export type Language = (typeof LANGUAGES)[number];
/** "system" follows the browser's languages. */
export type LanguageChoice = Language | "system";

const KEY = "codeforge.language";

const loaders: Record<Exclude<Language, "en">, () => Promise<Record<MessageKey, string>>> = {
  es: async () => (await import("./es.ts")).es,
};

/** This browser's choice (a client setting, like the theme). */
export function languageChoice(): LanguageChoice {
  const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return stored === "system" || LANGUAGES.includes(stored as Language)
    ? (stored as LanguageChoice)
    : "system";
}

/** The first of the browser's languages CodeForge has, else English. */
export function resolveLanguage(choice: LanguageChoice, preferred: readonly string[]): Language {
  if (choice !== "system") return choice;
  for (const tag of preferred) {
    const base = tag.toLowerCase().split("-")[0];
    const found = LANGUAGES.find((language) => language === base);
    if (found) return found;
  }
  return "en";
}

/** Loads the chosen language's catalog before the app renders; English needs nothing. */
export async function loadLanguage(): Promise<void> {
  const preferred = typeof navigator === "undefined" ? [] : navigator.languages;
  const language = resolveLanguage(languageChoice(), preferred);
  if (language !== "en") {
    try {
      setCatalog(language, await loaders[language]());
    } catch {
      // A catalog that fails to load leaves the app in English rather than blank.
      return;
    }
  }
  document.documentElement.lang = language;
}

/** Saves the choice and reloads, so every label is read again in the new language. */
export function chooseLanguage(choice: LanguageChoice): void {
  localStorage.setItem(KEY, choice);
  window.location.reload();
}
