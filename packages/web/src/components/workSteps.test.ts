import type { ItemView } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { currentCall, type Entry, foldWork, groupStep, itemStep, todoStep } from "./workSteps.ts";

let sequence = 0;
function item(kind: string, extra: Partial<ItemView> = {}): ItemView {
  sequence += 1;
  return {
    id: `item-${sequence}`,
    kind,
    status: "done",
    sequence,
    payload: {},
    ...extra,
  } as ItemView;
}
const entry = (i: ItemView): Entry => ({ type: "item", at: i.sequence, item: i });

describe("the agent's work as a rail of steps (decision 326)", () => {
  it("puts the tools between two replies on one rail", () => {
    const text = item("assistant-text");
    const search = item("web-search");
    const edit = item("file-change");
    const reply = item("assistant-text");
    const shown = foldWork([text, search, edit, reply].map(entry));
    expect(shown.map((s) => s.type)).toEqual(["item", "work", "item"]);
    const work = shown[1];
    expect(work?.type === "work" && work.steps).toEqual([{ type: "tools", items: [search, edit] }]);
  });

  it("folds tool calls of any sort into one step, with the reasoning between them (decision 347)", () => {
    const one = item("command");
    const thought = item("reasoning-summary");
    const two = item("command");
    const tool = item("tool-call");
    const [work] = foldWork([one, thought, two, tool].map(entry));
    expect(work?.type === "work" && work.steps).toEqual([
      { type: "tools", items: [one, thought, two, tool] },
    ]);
  });

  it("keeps a tool that returned images out of the fold", () => {
    const [one, two] = [item("command"), item("file-change")];
    const image = `${"a".repeat(64)}.png`;
    const shot = item("tool-call", { payload: { name: "unityMCP: shot", images: [{ image }] } });
    const [work] = foldWork([one, two, shot].map(entry));
    expect(work?.type === "work" && work.steps).toEqual([
      { type: "tools", items: [one, two] },
      { type: "item", item: shot },
    ]);
  });

  it("names the newest call running, or the last one made between two calls", () => {
    const [one, two] = [item("command", { status: "running" }), item("tool-call")];
    const thought = item("reasoning-summary", { status: "running" });
    expect(currentCall([one, two, thought])).toBe(one);
    expect(currentCall([two, thought])).toBe(two);
  });

  it("leaves out a notice that was cleared, which parts nothing (decision 362)", () => {
    const [one, two] = [item("command"), item("command")];
    const cleared = item("notice", { payload: { code: "no_response", cleared: true } });
    const standing = item("notice", { payload: { code: "no_response" } });
    const shown = foldWork([one, cleared, two, standing].map(entry));
    expect(shown).toEqual([
      { type: "work", at: one.sequence, steps: [{ type: "tools", items: [one, two] }] },
      entry(standing),
    ]);
  });

  it("leaves a lone command a step of its own", () => {
    const thought = item("reasoning-summary");
    const one = item("command");
    const [work] = foldWork([thought, one].map(entry));
    expect(work?.type === "work" && work.steps).toEqual([
      { type: "item", item: thought },
      { type: "item", item: one },
    ]);
  });

  it("puts images looked at in a row in one strip, a lone one too (decision 329)", () => {
    const view = () => item("tool-call", { payload: { name: "View image", summary: "/a.png" } });
    const [a, b, c, d] = [view(), view(), view(), view()];
    const blank = item("reasoning-summary");
    const thought = item("reasoning-summary", { payload: { text: "It looks right." } });
    const tool = item("tool-call", { payload: { name: "unityMCP: shot" } });
    const [work] = foldWork([a, blank, b, thought, c, tool, d].map(entry));
    expect(work?.type === "work" && work.steps).toEqual([
      { type: "images", items: [a, b] },
      { type: "item", item: thought },
      { type: "images", items: [c] },
      { type: "item", item: tool },
      { type: "images", items: [d] },
    ]);
  });

  it("keeps commands before an image apart from those after it", () => {
    const commands = [item("command"), item("command"), item("command"), item("command")];
    const [one, two, three, four] = commands as [ItemView, ItemView, ItemView, ItemView];
    const look = item("tool-call", { payload: { name: "View image" } });
    const [work] = foldWork([one, two, look, three, four].map(entry));
    expect(work?.type === "work" && work.steps).toEqual([
      { type: "tools", items: [one, two] },
      { type: "images", items: [look] },
      { type: "tools", items: [three, four] },
    ]);
  });

  it("ends a rail at an ask or a plan", () => {
    const one = item("tool-call");
    const plan = item("todo-list");
    const two = item("tool-call");
    const shown = foldWork([entry(one), entry(plan), entry(two)]);
    expect(shown.map((s) => s.type)).toEqual(["work", "item", "work"]);
  });
});

describe("a step's mark", () => {
  it("is a check once a tool is done, a quiet dot for a finished thought", () => {
    expect(itemStep(item("tool-call"))).toBe("done");
    expect(itemStep(item("reasoning-summary"))).toBe("thought");
  });

  it("turns while it runs and shows a stop", () => {
    expect(itemStep(item("command", { status: "running" }))).toBe("running");
    expect(itemStep(item("command", { status: "stopped" }))).toBe("stopped");
  });

  it("is a cross for a failure, a command's non-zero exit or a tool's error", () => {
    expect(itemStep(item("tool-call", { status: "failed" }))).toBe("failed");
    expect(itemStep(item("command", { payload: { exitCode: 1 } }))).toBe("failed");
    expect(itemStep(item("command", { payload: { exitCode: 0 } }))).toBe("done");
    expect(itemStep(item("web-fetch", { payload: { error: "404" } }))).toBe("failed");
  });

  it("of a group is its liveliest or worst item", () => {
    const done = item("command");
    const failed = item("command", { payload: { exitCode: 2 } });
    const running = item("command", { status: "running" });
    expect(groupStep([done, item("reasoning-summary"), done])).toBe("done");
    expect(groupStep([done, failed])).toBe("failed");
    expect(groupStep([failed, running])).toBe("running");
  });

  it("of a plan entry is done, in progress or still to come", () => {
    expect(todoStep("done")).toBe("done");
    expect(todoStep("in-progress")).toBe("running");
    expect(todoStep("pending")).toBe("pending");
    expect(todoStep(undefined)).toBe("pending");
  });
});
