import type { ItemView, ThreadId } from "@codeforge/contracts";
import { beforeEach, describe, expect, it } from "vitest";
import {
  artifactOf,
  CHAT_WIDTH,
  clampChatWidth,
  fileOf,
  type OpenArtifact,
  savedVersions,
  useArtifacts,
} from "./artifacts.ts";

const THREAD = "thr_a" as ThreadId;
const ID = "art_01a27dc8-9ea4-70ba-9d09-027b21d08c97";
const PAGE = "a".repeat(64);

const item = (sequence: number, payload: Record<string, unknown>, kind = "page") =>
  ({ id: `itm_${sequence}`, kind, sequence, payload }) as unknown as ItemView;
const saved = (version: number) => ({
  artifact: ID,
  version,
  format: "markdown",
  title: `Plan ${version}`,
  page: PAGE,
  bytes: 4,
});
const tab = (id: string, version: number | null = 1): OpenArtifact => ({
  id,
  title: id,
  format: "html",
  page: PAGE,
  version,
});
const tabs = () => useArtifacts.getState().tabs.map((t) => `${t.id}@${t.version}`);

describe("artifacts beside the chat (decision 360)", () => {
  beforeEach(() => useArtifacts.getState().close());

  it("reads an artifact's version, and a page show_page drew, from their items", () => {
    expect(artifactOf(item(1, saved(2)))).toEqual({
      id: ID,
      title: "Plan 2",
      format: "markdown",
      page: PAGE,
      version: 2,
    });
    expect(artifactOf(item(1, { page: PAGE, title: "Chart" }))).toMatchObject({
      id: "itm_1",
      version: null,
    });
    expect(artifactOf(item(1, { page: "../etc" }))).toBeNull();
    expect(artifactOf(item(1, saved(1), "notice"))).toBeNull();
    const items = { a: item(5, saved(2)), b: item(2, saved(1)), c: item(3, { page: PAGE }) };
    expect(savedVersions(items).map((a) => a.version)).toEqual([1, 2]);
  });

  it("opens a new artifact by itself, and a later version only where it is open", () => {
    const { arrived, closeTab } = useArtifacts.getState();
    arrived(THREAD, tab("a", 1));
    arrived(THREAD, tab("b", 1));
    arrived(THREAD, tab("a", 2));
    expect(tabs()).toEqual(["a@2", "b@1"]);
    // The one being read stays in front.
    expect(useArtifacts.getState().active).toBe("b");
    closeTab("a");
    arrived(THREAD, tab("a", 3));
    expect(tabs()).toEqual(["b@1"]);
  });

  it("closing the tab in front shows its neighbour, and the last one brings the board back", () => {
    const { open, closeTab } = useArtifacts.getState();
    for (const id of ["a", "b", "c"]) open(THREAD, tab(id));
    open(THREAD, tab("b"));
    closeTab("b");
    expect(useArtifacts.getState().active).toBe("c");
    closeTab("c");
    expect(useArtifacts.getState().active).toBe("a");
    closeTab("a");
    expect(useArtifacts.getState().threadId).toBeNull();
  });

  it("another thread starts with its own tabs", () => {
    const { open } = useArtifacts.getState();
    open(THREAD, tab("a"));
    open("thr_b" as ThreadId, tab("b"));
    expect(tabs()).toEqual(["b@1"]);
  });

  it("names the download after the title, safely", () => {
    expect(fileOf("Q4: plan / draft", "markdown")).toEqual({
      name: "Q4- plan - draft.md",
      type: "text/markdown",
    });
    expect(fileOf("../..", "csv").name).toBe("artifact.csv");
  });

  it("keeps the chat's width within its limits", () => {
    expect([0, Number.NaN, 10, 500.4, 9999].map(clampChatWidth)).toEqual([
      CHAT_WIDTH.start,
      CHAT_WIDTH.start,
      CHAT_WIDTH.least,
      500,
      CHAT_WIDTH.most,
    ]);
  });
});
