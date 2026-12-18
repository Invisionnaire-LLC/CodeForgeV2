import { describe, expect, it } from "vitest";
import { themeIdFor } from "./ids.ts";

describe("the theme editor's ids (decision 368)", () => {
  it("keeps an edited theme's id and gives a new one an id no other theme has", () => {
    expect(themeIdFor("Anything", "night-owl", ["night-owl"])).toBe("night-owl");
    expect(themeIdFor("Night Owl", null, [])).toBe("night-owl");
    expect(themeIdFor("Night Owl", null, ["night-owl", "night-owl-2"])).toBe("night-owl-3");
    expect(themeIdFor("Cyber", null, [])).toBe("cyber-2");
    expect(themeIdFor("!!!", null, [])).toBe("theme");
  });
});
