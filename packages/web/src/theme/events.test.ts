import { afterEach, describe, expect, it } from "vitest";
import {
  eventInputs,
  NEVER,
  noteMoment,
  resetThemeEvents,
  SHADER_NAMES,
  THEME_EVENTS,
} from "./events.ts";
import { shaderSource } from "./shader.ts";

const canvas = {
  box: { left: 100, top: 50, right: 500, bottom: 350, width: 400, height: 300 } as DOMRect,
  width: 200,
  height: 150,
};

describe("events for themes (decision 376)", () => {
  afterEach(resetThemeEvents);

  it("gives the shader each event's age in seconds, never-seen ones far off", () => {
    noteMoment("sent", 1000, 300, 200);
    const { ages } = eventInputs(3500, canvas);
    expect(ages[THEME_EVENTS.indexOf("sent")]).toBeCloseTo(2.5);
    expect(ages[THEME_EVENTS.indexOf("replied")]).toBe(NEVER);
  });

  it("places an event in the canvas's pixels, counting up from the bottom as gl_FragCoord does", () => {
    noteMoment("sent", 0, 300, 200);
    const { places } = eventInputs(0, canvas);
    const i = THEME_EVENTS.indexOf("sent");
    // 200 CSS px right of the canvas's left at half scale; 150 CSS px above its foot.
    expect([places[i * 2], places[i * 2 + 1]]).toEqual([100, 75]);
  });

  it("names every event and state for the shader, in the order its arrays use", () => {
    expect(SHADER_NAMES).toContain("#define CF_SENT 0");
    expect(SHADER_NAMES).toContain(`#define CF_UNFOLD ${THEME_EVENTS.length - 1}`);
    expect(SHADER_NAMES).toContain("#define CF_NEEDS_INPUT 2");
    const source = shaderSource("void mainImage(out vec4 c, in vec2 p) {}");
    for (const name of ["cfEventAge", "cfEventAt", "cfState", "cfStateAge", "CF_SENT"]) {
      expect(source).toContain(name);
    }
    // The names come before the theme's code, whose lines count from 1.
    expect(source.indexOf("CF_SENT")).toBeLessThan(source.indexOf("#line 1"));
  });

  it("reads idle with no thread open", () => {
    expect(eventInputs(0, canvas)).toMatchObject({ state: 0, stateAge: NEVER });
  });
});
