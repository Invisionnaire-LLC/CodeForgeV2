import { uploadThemeFont } from "@codeforge/client-runtime";
import type { ThemeFont } from "@codeforge/contracts";
import { desktop, deviceToken } from "../client.tsx";
import type { CarriedFont } from "./importer.ts";

/** Keeps a font file on the server for a theme (decision 371): its stored name, or null. */
export async function keepFont(font: Blob): Promise<string | null> {
  const token = desktop ? await desktop.getToken() : deviceToken.get();
  const saved = await uploadThemeFont(window.location.origin, token, font);
  return saved.ok ? saved.file : null;
}

/** Keeps the fonts an imported file carries; the theme's font list, or null if one failed. */
export async function keepCarried(
  carried: readonly CarriedFont[],
  kept: readonly ThemeFont[],
): Promise<ThemeFont[] | null> {
  const fonts = [...kept];
  for (const item of carried) {
    const bytes = Uint8Array.from(atob(item.data), (c) => c.charCodeAt(0));
    const file = await keepFont(new Blob([bytes]));
    if (!file) return null;
    fonts.push({ ...item.font, file });
  }
  return fonts;
}

/** A kept font's bytes as base64, for a theme file to carry; null when it cannot be read. */
export async function fontBase64(file: string): Promise<string | null> {
  const response = await fetch(`/api/theme-fonts/${file}`).catch(() => null);
  if (!response?.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
