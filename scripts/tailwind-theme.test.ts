import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { THEME_TOKENS } from "../packages/contracts/src/entities.ts";

// The `@theme inline` block of the web client's stylesheet: Tailwind's colour names, each read
// from a theme token (decision 276).
const indexCss = readFileSync(new URL("../packages/web/src/index.css", import.meta.url), "utf8");
const themeBlock = /@theme inline \{([\s\S]*?)\n\}/.exec(indexCss)?.[1];
const stylesCss = readFileSync(new URL("../packages/web/src/styles.css", import.meta.url), "utf8");

describe("Tailwind follows the theme", () => {
  it("names every theme token, so a theme's colours reach the utilities", () => {
    expect(themeBlock).toBeDefined();
    for (const token of THEME_TOKENS) expect(themeBlock).toContain(`var(--${token})`);
  });

  it("sets no colour of its own: each one is a theme token", () => {
    const colours = [...(themeBlock ?? "").matchAll(/--color-[\w-]+:\s*([^;]+);/g)];
    expect(colours.length).toBeGreaterThan(0);
    for (const [, value] of colours) expect(value).toMatch(/^var\(--[\w-]+\)$/);
  });
});

describe("the narrow window", () => {
  // Screens moved to utilities and the rules still in the stylesheet change at the same width
  // (decision 279).
  it("is the width the stylesheet's own narrow rules use", () => {
    const narrow = /@custom-variant narrow \(@media \(max-width: (\d+)px\)\);/.exec(indexCss)?.[1];
    expect(narrow).toBeDefined();
    expect(stylesCss).toContain(`@media (max-width: ${narrow}px)`);
  });
});
