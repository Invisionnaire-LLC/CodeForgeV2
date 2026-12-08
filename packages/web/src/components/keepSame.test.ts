import { describe, expect, it } from "vitest";
import { keepSame } from "./keepSame.ts";

describe("a turn that did not change keeps its list, so it is not drawn again (decision 234)", () => {
  const same = (a: { item: object }, b: { item: object }) => a.item === b.item;
  const one = { item: {} };
  const two = { item: {} };

  it("hands back the earlier list when every entry is the same", () => {
    const before = [one, two];
    expect(keepSame(before, [{ item: one.item }, { item: two.item }], same)).toBe(before);
  });

  it("hands back the new list when an entry changed, was added or was removed", () => {
    const before = [one, two];
    const changed = [one, { item: {} }];
    expect(keepSame(before, changed, same)).toBe(changed);
    const added = [one, two, { item: {} }];
    expect(keepSame(before, added, same)).toBe(added);
    const removed = [one];
    expect(keepSame(before, removed, same)).toBe(removed);
    expect(keepSame(undefined, removed, same)).toBe(removed);
  });
});
