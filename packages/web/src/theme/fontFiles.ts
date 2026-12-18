import { uploadThemeFont, uploadThemeImage } from "@codeforge/client-runtime";
import type { ThemeFont, ThemeImage } from "@codeforge/contracts";
import { desktop, deviceToken } from "../client.tsx";
import type { CarriedFont, CarriedImage } from "./importer.ts";

/** Keeps a font file on the server for a theme (decision 371): its stored name, or null. */
export async function keepFont(font: Blob): Promise<string | null> {
  const token = desktop ? await desktop.getToken() : deviceToken.get();
  const saved = await uploadThemeFont(window.location.origin, token, font);
  return saved.ok ? saved.file : null;
}

/** Keeps an image on the server for a theme (decision 375): its stored name, or null. */
export async function keepImage(image: Blob): Promise<string | null> {
  const token = desktop ? await desktop.getToken() : deviceToken.get();
  const saved = await uploadThemeImage(window.location.origin, token, image);
  return saved.ok ? saved.file : null;
}

const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));

/** Keeps the fonts an imported file carries; the theme's font list, or null if one failed. */
export async function keepCarried(
  carried: readonly CarriedFont[],
  kept: readonly ThemeFont[],
): Promise<ThemeFont[] | null> {
  const fonts = [...kept];
  for (const item of carried) {
    const file = await keepFont(new Blob([bytesOf(item.data)]));
    if (!file) return null;
    fonts.push({ ...item.font, file });
  }
  return fonts;
}

/** Keeps the images an imported file carries; the theme's image list, or null if one failed. */
export async function keepCarriedImages(
  carried: readonly CarriedImage[],
  kept: readonly ThemeImage[],
): Promise<ThemeImage[] | null> {
  const images = [...kept];
  for (const item of carried) {
    const file = await keepImage(new Blob([bytesOf(item.data)]));
    if (!file) return null;
    images.push({ name: item.name, file });
  }
  return images;
}

/** A kept font's or image's bytes as base64, for a theme file to carry; null when unreadable. */
export async function fileBase64(kind: "fonts" | "images", file: string): Promise<string | null> {
  const response = await fetch(`/api/theme-${kind}/${file}`).catch(() => null);
  if (!response?.ok) return null;
  const bytes = new Uint8Array(await response.arrayBuffer());
  let text = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
