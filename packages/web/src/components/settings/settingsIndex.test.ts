import { describe, expect, it } from "vitest";
import { en, type MessageKey } from "../../i18n/en.ts";
import { SETTINGS_GROUPS, SETTINGS_INDEX, searchSettings } from "./settingsIndex.ts";

const text = (key: MessageKey) => en[key];

describe("the Settings search (decision 296)", () => {
  it("finds a setting by any words of its name or line, case ignored", () => {
    const hits = searchSettings("WORKTREE location", text, true);
    expect(hits).toEqual([
      {
        to: "/settings/threads",
        id: "worktree-dir",
        label: en["threads.worktreeDir"],
        page: "Threads",
      },
    ]);
  });

  it("finds pages by name, before settings", () => {
    const hits = searchSettings("threads", text, true);
    expect(hits[0]).toEqual({
      to: "/settings/threads",
      id: null,
      label: "Threads",
      page: "Threads",
    });
  });

  it("leaves out admin pages for a device that is not one", () => {
    expect(searchSettings("accounts", text, false)).toEqual([]);
    expect(searchSettings("accounts", text, true)).toHaveLength(1);
  });

  it("lists the pages still to come, locked, and the search leaves them out (decision 299)", () => {
    const soon = SETTINGS_GROUPS.flatMap((g) => g.soon);
    expect(soon.length).toBeGreaterThan(0);
    const live = new Set(SETTINGS_GROUPS.flatMap((g) => g.pages.map((p) => p.label)));
    for (const page of soon) expect(live.has(page.label), page.label).toBe(false);
    expect(searchSettings("voice", text, true)).toEqual([]);
  });

  it("finds nothing for an empty query", () => {
    expect(searchSettings("  ", text, true)).toEqual([]);
  });

  it("lists each setting once, on a page of the menu", () => {
    const ids = SETTINGS_INDEX.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    const pages = new Set(SETTINGS_GROUPS.flatMap((g) => g.pages.map((p) => p.to)));
    for (const row of SETTINGS_INDEX) expect(pages.has(row.to), row.id).toBe(true);
  });
});
