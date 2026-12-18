import type { ThemeFont, ThemeImage } from "@codeforge/contracts";

const FORMATS: Readonly<Record<string, string>> = {
  woff2: "woff2",
  woff: "woff",
  ttf: "truetype",
  otf: "opentype",
};

/**
 * The `@font-face` rules for a theme's fonts (decision 371). Each file is served by the app's
 * own server, so the page's `font-src 'self'` covers it; the contracts keep family names and
 * file names to characters that cannot end a CSS string.
 */
export function fontFaces(fonts: readonly ThemeFont[]): string {
  return fonts
    .map((font) => {
      const ext = font.file.split(".").pop() ?? "";
      return [
        "@font-face {",
        `  font-family: "${font.family}";`,
        `  src: url("/api/theme-fonts/${font.file}") format("${FORMATS[ext] ?? ext}");`,
        `  font-weight: ${font.weight ?? "400"};`,
        `  font-style: ${font.style ?? "normal"};`,
        "  font-display: swap;",
        "}",
      ].join("\n");
    })
    .join("\n");
}

/**
 * A theme's images as CSS variables (decision 375): `--image-<name>` holds a `url(...)` its CSS
 * uses in `background` or `border-image`. Each file is served by the app's own server, under the
 * page's `img-src 'self'`; the contracts keep names and file names to characters that cannot end
 * a CSS string.
 */
export function imageVars(images: readonly ThemeImage[]): string {
  if (images.length === 0) return "";
  const lines = images.map(
    (image) => `  --image-${image.name}: url("/api/theme-images/${image.file}");`,
  );
  return [":root {", ...lines, "}"].join("\n");
}
