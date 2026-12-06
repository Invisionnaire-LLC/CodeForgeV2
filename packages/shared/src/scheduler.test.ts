import { describe, expect, it } from "vitest";
import { createManualScheduler } from "./scheduler.ts";

describe("createManualScheduler", () => {
  it("runs due timers in time order and advances the clock to each", () => {
    const s = createManualScheduler();
    const start = s.clock.now();
    const seen: [string, number][] = [];
    s.setTimeout(() => seen.push(["b", s.clock.now() - start]), 20);
    s.setTimeout(() => seen.push(["a", s.clock.now() - start]), 10);
    s.setTimeout(() => seen.push(["late", s.clock.now() - start]), 100);
    s.advance(50);
    expect(seen).toEqual([
      ["a", 10],
      ["b", 20],
    ]);
    expect(s.clock.now() - start).toBe(50);
    expect(s.pending).toBe(1);
  });

  it("runs timers scheduled by timers, and honours cancel", () => {
    const s = createManualScheduler();
    const seen: string[] = [];
    const cancel = s.setTimeout(() => seen.push("cancelled"), 5);
    s.setTimeout(() => {
      seen.push("first");
      s.setTimeout(() => seen.push("chained"), 5);
    }, 5);
    cancel();
    s.runAll();
    expect(seen).toEqual(["first", "chained"]);
  });

  it("stops a runaway loop", () => {
    const s = createManualScheduler();
    const loop = () => {
      s.setTimeout(loop, 1);
    };
    loop();
    expect(() => s.runAll(50)).toThrow(/more than 50/);
  });
});
