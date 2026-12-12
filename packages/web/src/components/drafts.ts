/**
 * The message being written in each thread's composer, kept on this device so leaving the thread
 * (another thread, Settings, a reload) does not lose it (decision 317). Only the text is kept:
 * attachments are uploads of the page that made them.
 */
const KEY = "codeforge.drafts";
/** Drafts of threads not opened for a long while, or deleted, give way to newer ones. */
export const MAX_DRAFTS = 50;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Drafts = Record<string, { text: string; at: number }>;

const local = (): DraftStorage | undefined =>
  typeof localStorage === "undefined" ? undefined : localStorage;

function load(storage: DraftStorage): Drafts {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    const drafts: Drafts = {};
    for (const [id, draft] of Object.entries(saved)) {
      const { text, at } = (draft ?? {}) as { text?: unknown; at?: unknown };
      if (typeof text === "string" && text !== "" && typeof at === "number")
        drafts[id] = { text, at };
    }
    return drafts;
  } catch {
    return {};
  }
}

export function readDraft(threadId: string, storage = local()): string {
  return storage ? (load(storage)[threadId]?.text ?? "") : "";
}

/** Saves the thread's draft; an empty one is forgotten. */
export function writeDraft(
  threadId: string,
  text: string,
  storage = local(),
  now = Date.now(),
): void {
  if (!storage) return;
  const drafts = load(storage);
  if ((drafts[threadId]?.text ?? "") === text) return;
  if (text === "") delete drafts[threadId];
  else drafts[threadId] = { text, at: now };
  const kept = Object.entries(drafts)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_DRAFTS);
  try {
    if (kept.length === 0) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // A full storage keeps the draft on the page only, as before.
  }
}
