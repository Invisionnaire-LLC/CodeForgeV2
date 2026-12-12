import { describe, expect, it } from "vitest";
import { MAX_DRAFTS, readDraft, writeDraft } from "./drafts.ts";

function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

describe("composer drafts", () => {
  it("keeps each thread's draft apart and gives it back when the thread is opened again", () => {
    const storage = memory();
    writeDraft("th_a", "half a message", storage, 1);
    writeDraft("th_b", "another one", storage, 2);
    expect(readDraft("th_a", storage)).toBe("half a message");
    expect(readDraft("th_b", storage)).toBe("another one");
    expect(readDraft("th_c", storage)).toBe("");
  });

  it("forgets a draft once it is empty, as after sending", () => {
    const storage = memory();
    writeDraft("th_a", "to send", storage, 1);
    writeDraft("th_a", "", storage, 2);
    expect(readDraft("th_a", storage)).toBe("");
    expect(storage.items.size).toBe(0);
  });

  it("keeps only the newest drafts, so deleted threads do not pile up", () => {
    const storage = memory();
    for (let i = 0; i <= MAX_DRAFTS; i++) writeDraft(`th_${i}`, `draft ${i}`, storage, i);
    expect(readDraft("th_0", storage)).toBe("");
    expect(readDraft("th_1", storage)).toBe("draft 1");
    expect(readDraft(`th_${MAX_DRAFTS}`, storage)).toBe(`draft ${MAX_DRAFTS}`);
  });

  it("reads damaged storage as no drafts", () => {
    const storage = memory();
    storage.setItem("codeforge.drafts", "not json");
    expect(readDraft("th_a", storage)).toBe("");
    storage.setItem("codeforge.drafts", JSON.stringify({ th_a: { text: 3, at: 1 } }));
    expect(readDraft("th_a", storage)).toBe("");
    writeDraft("th_b", "fine", storage, 1);
    expect(readDraft("th_b", storage)).toBe("fine");
  });
});
