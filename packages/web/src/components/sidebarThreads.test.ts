import { describe, expect, it } from "vitest";
import {
  afterSettle,
  shelfRows,
  sidebarLists,
  splitSettled,
  underParents,
} from "./sidebarThreads.ts";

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

describe("sidebarLists (decision 224)", () => {
  const inProject = (
    id: string,
    projectId: string,
    at: number,
    settledAt: number | null = null,
  ) => ({
    ...thread(id, at, settledAt),
    projectId,
  });

  it("puts the settled threads of every project on one shelf, latest settled first", () => {
    const { settled } = sidebarLists([
      inProject("a", "one", 9, 3),
      inProject("b", "two", 1, 8),
      inProject("c", "one", 5),
      inProject("d", "two", 2, 5),
    ]);
    expect(settled.map((t) => t.id)).toEqual(["b", "d", "a"]);
  });

  it("leaves each project only its threads in play, latest activity first", () => {
    const { inPlay } = sidebarLists([
      inProject("a", "one", 1),
      inProject("b", "one", 7),
      inProject("c", "one", 9, 4),
      inProject("d", "two", 3, 2),
    ]);
    expect(inPlay.get("one")?.map((t) => t.id)).toEqual(["b", "a"]);
    expect(inPlay.has("two")).toBe(false);
  });
});

describe("underParents (decision 381)", () => {
  const child = (id: string, at: number, parentThreadId: string) => ({
    ...thread(id, at),
    parentThreadId,
    projectId: "one",
  });

  it("puts the threads an agent started right under the thread that started them", () => {
    const { inPlay } = sidebarLists([
      { ...thread("p", 5), projectId: "one" },
      child("c1", 9, "p"),
      { ...thread("q", 7), projectId: "one" },
      child("c2", 6, "p"),
    ]);
    expect(ids(inPlay.get("one") ?? [])).toEqual(["q", "p", "c1", "c2"]);
  });

  it("leaves one whose parent is not listed in its own place", () => {
    expect(ids(underParents([thread("a", 3), child("c", 2, "gone"), thread("b", 1)]))).toEqual([
      "a",
      "c",
      "b",
    ]);
  });
});
