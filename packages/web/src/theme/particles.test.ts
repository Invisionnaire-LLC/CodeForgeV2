import { describe, expect, it } from "vitest";
import { alphaOf, emitterOf, spawn, step } from "./particles.ts";

// A fixed sequence in place of Math.random, so a particle's birth is known.
const fixed = (value: number) => () => value;

describe("themes' particles (decision 379)", () => {
  it("fills in an emitter's defaults and reads a number as a range", () => {
    const e = emitterOf({ target: "main", count: 5, speed: 30, size: [3, 1] });
    expect(e).toMatchObject({ from: "area", direction: 90, spread: 20, speed: [30, 30] });
    expect(e.size).toEqual([1, 3]);
    expect(e.colors).toBeNull();
    // Over the page, everywhere in the element, unfeathered and unblended unless asked.
    expect(e).toMatchObject({ zIndex: null, region: null, feather: 0, blend: "normal" });
    const inside = emitterOf({
      target: "nav",
      count: 5,
      zIndex: 1,
      region: [0, 0, 300, 90],
      feather: 20,
      blend: "add",
    });
    expect(inside).toMatchObject({ zIndex: 1, region: [0, 0, 300, 90], feather: 20, blend: "add" });
  });

  it("is born just outside the side it comes from and travels its way", () => {
    const e = emitterOf({ target: "main", count: 1, from: "top", direction: 90, spread: 0 });
    const p = spawn(e, 200, 100, "#43eddc", fixed(0.5));
    expect(p.y).toBeLessThan(0);
    expect(p.x).toBe(100);
    expect(p.vx).toBeCloseTo(0);
    expect(p.vy).toBeGreaterThan(0);
    expect(p.color).toBe("#43eddc");
    const left = emitterOf({ target: "main", count: 1, from: "left", direction: 0, spread: 0 });
    const q = spawn(left, 200, 100, "#ffffff", fixed(0.5));
    expect(q.x).toBeLessThan(0);
    expect(q.vx).toBeGreaterThan(0);
  });

  it("dies when its life is over or it has left the box", () => {
    const e = emitterOf({ target: "main", count: 1, from: "top", speed: 100, life: 10, spread: 0 });
    const p = spawn(e, 50, 50, "#ffffff", fixed(0.5));
    expect(step(p, 0.3, 50, 50)).toBe(true);
    expect(step(p, 1, 50, 50)).toBe(false);
    const still = emitterOf({ target: "main", count: 1, speed: 0, life: 1 });
    const q = spawn(still, 50, 50, "#ffffff", fixed(0.5));
    expect(step(q, 0.5, 50, 50)).toBe(true);
    expect(step(q, 0.6, 50, 50)).toBe(false);
  });

  it("fades in and out over its life", () => {
    const e = emitterOf({ target: "main", count: 1, opacity: 1, life: 10 });
    const p = spawn(e, 50, 50, "#ffffff", fixed(0.5));
    expect(alphaOf(e, p)).toBe(0);
    p.age = 5;
    expect(alphaOf(e, p)).toBe(1);
    p.age = 9.5;
    expect(alphaOf(e, p)).toBeCloseTo(0.25);
  });
});
