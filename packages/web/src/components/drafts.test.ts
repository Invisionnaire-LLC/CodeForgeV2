import type { AttachmentRef } from "@codeforge/contracts";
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
    writeDraft("th_a", { text: "half a message" }, storage, 1);
    writeDraft("th_b", { text: "another one" }, storage, 2);
    expect(readDraft("th_a", storage).text).toBe("half a message");
    expect(readDraft("th_b", storage).text).toBe("another one");
    expect(readDraft("th_c", storage).text).toBe("");
  });

  it("forgets a draft once it is empty, as after sending", () => {
    const storage = memory();
    writeDraft("th_a", { text: "to send" }, storage, 1);
    writeDraft("th_a", { text: "" }, storage, 2);
    expect(readDraft("th_a", storage).text).toBe("");
    expect(storage.items.size).toBe(0);
  });

  it("keeps only the newest drafts, so deleted threads do not pile up", () => {
    const storage = memory();
    for (let i = 0; i <= MAX_DRAFTS; i++) writeDraft(`th_${i}`, { text: `draft ${i}` }, storage, i);
    expect(readDraft("th_0", storage).text).toBe("");
    expect(readDraft("th_1", storage).text).toBe("draft 1");
    expect(readDraft(`th_${MAX_DRAFTS}`, storage).text).toBe(`draft ${MAX_DRAFTS}`);
  });

  it("keeps attachments with the text, and a draft of attachments alone", () => {
    const storage = memory();
    const ref = {
      id: "att_0190a0b0-0000-7000-8000-000000000001",
      name: "shot.png",
      mime: "image/png",
      size: 10,
      kind: "image",
    } as AttachmentRef;
    writeDraft("th_a", { text: "see this" }, storage, 1);
    writeDraft("th_a", { attachments: [ref] }, storage, 2);
    expect(readDraft("th_a", storage)).toEqual({ text: "see this", attachments: [ref] });
    writeDraft("th_a", { text: "" }, storage, 3);
    expect(readDraft("th_a", storage)).toEqual({ text: "", attachments: [ref] });
    writeDraft("th_a", { attachments: [] }, storage, 4);
    expect(storage.items.size).toBe(0);
  });

  it("reads damaged storage as no drafts", () => {
    const storage = memory();
    storage.setItem("codeforge.drafts", "not json");
    expect(readDraft("th_a", storage).text).toBe("");
    storage.setItem("codeforge.drafts", JSON.stringify({ th_a: { text: 3, at: 1 } }));
    expect(readDraft("th_a", storage).text).toBe("");
    writeDraft("th_b", { text: "fine" }, storage, 1);
    expect(readDraft("th_b", storage).text).toBe("fine");
    storage.setItem(
      "codeforge.drafts",
      JSON.stringify({ th_a: { text: "", attachments: [{ id: 1 }], at: 1 } }),
    );
    expect(readDraft("th_a", storage)).toEqual({ text: "", attachments: [] });
  });
});
