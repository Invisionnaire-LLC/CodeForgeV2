import type { ErrorCode } from "@codeforge/contracts";
import { en, type MessageKey } from "./en.ts";

export type MessageParams = Readonly<Record<string, string | number>>;

/** 999, 1.2k, 12k, 1.2m (10, context indicator). */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k`;
  if (n < 1_000_000) return `${Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}m`;
}

/** Bytes as a short size: 999 B, 1.2 KB, 12 MB. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "?";
  if (bytes < 1000) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1000;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/** The catalog in use: English until another language loads at startup (see `locale.ts`). */
let catalog: Readonly<Record<MessageKey, string>> = en;
let plurals = new Intl.PluralRules("en");

/** Switches every later `t` call to this language's catalog. */
export function setCatalog(language: string, messages: Readonly<Record<MessageKey, string>>) {
  catalog = messages;
  plurals = new Intl.PluralRules(language);
}

/**
 * Fills a message: `{name}` placeholders, and ICU-style plurals such as
 * `{count, plural, one {# step} other {# steps}}` where `#` is the number (10, i18n). A missing
 * parameter stays visible as `{name}`.
 */
export function format(template: string, params?: MessageParams): string {
  if (!params) return template;
  const withPlurals = template.replace(
    /\{(\w+), plural,((?:\s*(?:=\d+|zero|one|two|few|many|other)\s*\{[^{}]*\})+)\s*\}/g,
    (match, name: string, cases: string) => {
      const value = params[name];
      if (typeof value !== "number") return match;
      const options = new Map(
        [...cases.matchAll(/(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g)].map((m) => [
          m[1] as string,
          m[2] as string,
        ]),
      );
      const text =
        options.get(`=${value}`) ?? options.get(plurals.select(value)) ?? options.get("other");
      return text === undefined ? match : text.replace(/#/g, String(value));
    },
  );
  return withPlurals.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/** Looks up `key` in the catalog and fills it (see `format`). */
export function t(key: MessageKey, params?: MessageParams): string {
  return format(catalog[key] ?? en[key], params);
}

/** The translated message for a wire error code, with a generic fallback for new codes. */
export function errorText(code: ErrorCode | string): string {
  const key = `error.${code}`;
  return key in en ? t(key as MessageKey) : t("error.generic", { code });
}

/** Why a run failed. An `internal` code explains nothing, so its own message is shown with it. */
export function failureText(failure: { code: ErrorCode | string; message: string }): string {
  return failure.code === "internal" && failure.message
    ? t("error.internalReason", { reason: failure.message })
    : errorText(failure.code);
}
