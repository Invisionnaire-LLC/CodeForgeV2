/**
 * A starting shader for the theme editor (decision 373): a slow grid in the theme's accent over
 * its background, with a scan line and a glow that follows the pointer.
 */
export const SHADER_EXAMPLE = `void mainImage(out vec4 color, in vec2 coord) {
  vec2 uv = coord / iResolution.xy;
  vec2 cell = fract(coord / 48.0 + vec2(0.0, iTime * 0.05));
  float line = step(0.97, max(cell.x, cell.y));
  float scan = smoothstep(0.02, 0.0, abs(fract(uv.y - iTime * 0.08) - 0.5));
  float glow = 0.25 * exp(-length(coord - iMouse.xy) / 180.0);
  vec3 c = cfBg + cfAccent * (0.18 * line + 0.25 * scan + glow);
  color = vec4(c, 1.0);
}
`;
