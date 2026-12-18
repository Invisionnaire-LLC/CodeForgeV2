import { describe, expect, it } from "vitest";
import { fontFaces, imageVars } from "./fonts.ts";

describe("a theme's fonts (decision 371)", () => {
  it("become @font-face rules served from the app's own origin", () => {
    const css = fontFaces([
      { family: "Orbit Sans", weight: "100 900", file: `${"b".repeat(64)}.woff2` },
      { family: "Orbit Sans", style: "italic", file: `${"c".repeat(64)}.ttf` },
    ]);
    expect(css).toContain(`font-family: "Orbit Sans";`);
    expect(css).toContain(`src: url("/api/theme-fonts/${"b".repeat(64)}.woff2") format("woff2");`);
    expect(css).toContain("font-weight: 100 900;");
    expect(css).toContain(`format("truetype");`);
    expect(css).toContain("font-style: italic;");
    expect(fontFaces([])).toBe("");
  });
});

describe("a theme's images (decision 375)", () => {
  it("become CSS variables of urls on the app's own origin", () => {
    const css = imageVars([
      { name: "frame", file: `${"d".repeat(64)}.webp` },
      { name: "icon-book", file: `${"e".repeat(64)}.png` },
    ]);
    expect(css).toContain(`--image-frame: url("/api/theme-images/${"d".repeat(64)}.webp");`);
    expect(css).toContain(`--image-icon-book: url("/api/theme-images/${"e".repeat(64)}.png");`);
    expect(css.startsWith(":root {")).toBe(true);
    expect(imageVars([])).toBe("");
  });
});
