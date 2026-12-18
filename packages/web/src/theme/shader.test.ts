import { describe, expect, it } from "vitest";
import { rgb, shaderSource } from "./shader.ts";
import { SHADER_EXAMPLE } from "./shaderExample.ts";

describe("a theme's shader (decision 373)", () => {
  it("wraps Shadertoy's mainImage with the inputs and the theme's colors", () => {
    const source = shaderSource(SHADER_EXAMPLE);
    expect(source.startsWith("#version 300 es\n")).toBe(true);
    for (const name of ["iResolution", "iTime", "iMouse", "cfBg", "cfAccent"]) {
      expect(source).toContain(`uniform`);
      expect(source).toContain(name);
    }
    expect(source).toContain("mainImage(color, gl_FragCoord.xy);");
  });

  it("keeps the one #version line its own", () => {
    const source = shaderSource("#version 100\nvoid mainImage(out vec4 c, in vec2 p) {}");
    expect(source.match(/#version/g)).toHaveLength(1);
  });

  it("reads theme colors as 0–1 RGB", () => {
    expect(rgb("#ff8000")).toEqual([1, 128 / 255, 0]);
    expect(rgb("red")).toEqual([0, 0, 0]);
  });
});
