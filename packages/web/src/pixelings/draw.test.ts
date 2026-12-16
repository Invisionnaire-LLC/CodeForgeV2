import { describe, expect, it } from "vitest";
import { en } from "../i18n/en.ts";
import { es } from "../i18n/es.ts";
import { drawPixeling, lettering, lookFor } from "./draw.ts";
import { SIZE } from "./scenes.ts";

const STATES = ["running", "left", "done", "failed", "stopped", "ended"] as const;
const agent = { doing: "typing", word: "Working", contextPct: null } as const;

describe("a subagent's Pixeling (decision 356)", () => {
  it("looks the same every time, and unlike another agent's", () => {
    expect(lookFor("item-1", false)).toEqual(lookFor("item-1", false));
    expect(lookFor("item-1", false)).not.toEqual(lookFor("item-2", false));
    expect(lookFor("item-1", false).dot).toBeNull();
    expect(lookFor("item-1", true).dot).not.toBeNull();
  });

  it("draws every look, at work and at rest", () => {
    for (let i = 0; i < 200; i++) {
      const look = lookFor(`item-${i}`, i % 4 === 0);
      const working = drawPixeling(look, agent, 1000);
      expect(working).toHaveLength(SIZE * SIZE * 3);
      expect(working).not.toEqual(drawPixeling(look, { ...agent, doing: "still" }, 1000));
    }
  });

  it("shows how full the context is only when that is known", () => {
    const look = lookFor("item-1", false);
    // The bar's left end, over the hat.
    const at = (contextPct: number | null) => {
      const i = (4 * SIZE + 14) * 3;
      return [...drawPixeling(look, { ...agent, contextPct }, 0).slice(i, i + 3)];
    };
    expect(at(10)).toEqual([130, 230, 210]);
    expect(at(95)).toEqual([255, 80, 80]);
    expect(at(null)).not.toEqual(at(10));
  });

  it("has letters for every state's word, in each language, with room for the dots", () => {
    for (const catalog of [en, es])
      for (const state of STATES)
        expect(lettering(catalog[`subagents.state.${state}`])).toMatch(/^[A-Z ]{1,10}$/);
  });
});
