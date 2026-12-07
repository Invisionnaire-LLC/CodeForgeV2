import { describe, expect, it } from "vitest";
import { afterSettle, shelfRows, splitSettled } from "./sidebarThreads.ts";

const thread = (id: string, lastActivityAt: number, settledAt: number | null = null) => ({
  id,
  lastActivityAt,
  settledAt,
});
const ids = (threads: readonly { id: string }[]) => threads.map((t) => t.id);

describe("splitSettled", () => {
  it("lists threads in play by activity and settled ones by when they were settled", () => {
    const { open, settled } = splitSettled([
      thread("a", 10),
      thread("b", 30),
      thread("c", 50, 100),
      thread("d", 5, 300),
    ]);
    expect(ids(open)).toEqual(["b", "a"]);
    expect(ids(settled)).toEqual(["d", "c"]);
  });
});

describe("shelfRows", () => {
  const settled = [thread("a", 1, 5), thread("b", 1, 4), thread("c", 1, 3)];

  it("shows nothing while closed, except the thread on screen", () => {
    expect(shelfRows(settled, { expanded: false, limit: 10 })).toEqual([]);
    expect(ids(shelfRows(settled, { expanded: false, limit: 10, activeId: "b" }))).toEqual(["b"]);
  });

  it("shows the first rows while open, and the thread on screen even past them", () => {
    expect(ids(shelfRows(settled, { expanded: true, limit: 2 }))).toEqual(["a", "b"]);
    expect(ids(shelfRows(settled, { expanded: true, limit: 2, activeId: "c" }))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(ids(shelfRows(settled, { expanded: true, limit: 2, activeId: "a" }))).toEqual([
      "a",
      "b",
    ]);
  });
});

describe("afterSettle", () => {
  const ordered = [{ id: "a" }, { id: "b" }, { id: "c" }];

  it("goes to the next thread down, or up from the last one", () => {
    expect(afterSettle(ordered, "a")?.id).toBe("b");
    expect(afterSettle(ordered, "c")?.id).toBe("b");
  });

  it("goes nowhere when it was the only thread or is not listed", () => {
    expect(afterSettle([{ id: "a" }], "a")).toBeUndefined();
    expect(afterSettle(ordered, "x")).toBeUndefined();
  });
});
