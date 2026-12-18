import { BUILTIN_THEME_IDS, ThemeView } from "@codeforge/contracts";

/** Theme files larger than this are refused, as the web importer refuses them (10, themes). */
export const THEME_FILE_LIMIT = 256 * 1024;

/** An id made from a theme's name; a built-in theme's name gets `-custom` (decision 368). */
function themeIdOf(name: string): string {
  const id =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "theme";
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id) ? `${id}-custom` : id;
}

/**
 * A theme written by an agent or another app, in CodeForge's own format: `{ name, light?, dark?,
 * style?, customCss? }` (decisions 368, 369). The theme, or what is wrong with it in words an
 * agent can act on.
 */
export function parseThemeFile(
  input: string | Record<string, unknown>,
): { ok: true; theme: ThemeView } | { ok: false; problem: string } {
  let data: Record<string, unknown>;
  if (typeof input === "string") {
    if (input.length > THEME_FILE_LIMIT) return { ok: false, problem: "The file is over 256 KB." };
    try {
      data = JSON.parse(input) as Record<string, unknown>;
    } catch {
      return { ok: false, problem: "That is not valid JSON." };
    }
  } else {
    data = input;
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, problem: "A theme is one JSON object." };
  }
  const name = typeof data.name === "string" ? data.name.trim() : "";
  const parsed = ThemeView.safeParse({
    id: themeIdOf(name),
    name,
    light: data.light ?? null,
    dark: data.dark ?? null,
    ...(data.style === undefined ? {} : { style: data.style }),
    customCss: typeof data.customCss === "string" ? data.customCss : "",
    source: "codeforge",
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      ok: false,
      problem: `${issue?.path.join(".") || "theme"}: ${issue?.message ?? "not valid"}`,
    };
  }
  if (!parsed.data.light && !parsed.data.dark) {
    return { ok: false, problem: "A theme needs colors for light or dark mode." };
  }
  return { ok: true, theme: parsed.data };
}
