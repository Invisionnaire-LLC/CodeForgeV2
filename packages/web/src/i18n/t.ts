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

/** Looks up `key` and fills `{name}` placeholders; a missing parameter stays visible as `{name}`. */
export function t(key: MessageKey, params?: MessageParams): string {
  const template: string = en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/** The translated message for a wire error code, with a generic fallback for new codes. */
export function errorText(code: ErrorCode | string): string {
  const key = `error.${code}`;
  return key in en ? t(key as MessageKey) : t("error.generic", { code });
}
