import { AttachmentRef } from "@codeforge/contracts";

/**
 * The message being written in each thread's composer, kept on this device so leaving the thread
 * (another thread, Settings, a reload) does not lose it (decision 317). Attachments are kept as
 * the server's references to their uploads, which the server keeps a day while no message uses
 * them (decision 318).
 */
const KEY = "codeforge.drafts";
/** Drafts of threads not opened for a long while, or deleted, give way to newer ones. */
export const MAX_DRAFTS = 50;

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface Draft {
  text: string;
  attachments: readonly AttachmentRef[];
}
type Saved = Draft & { at: number };

const EMPTY: Draft = { text: "", attachments: [] };

const local = (): DraftStorage | undefined =>
  typeof localStorage === "undefined" ? undefined : localStorage;

function load(storage: DraftStorage): Record<string, Saved> {
  try {
    const saved: unknown = JSON.parse(storage.getItem(KEY) ?? "{}");
    if (typeof saved !== "object" || saved === null || Array.isArray(saved)) return {};
    const drafts: Record<string, Saved> = {};
    for (const [id, draft] of Object.entries(saved)) {
      const { text, at, attachments } = (draft ?? {}) as Record<string, unknown>;
      if (typeof text !== "string" || typeof at !== "number") continue;
      const refs = Array.isArray(attachments)
        ? attachments.flatMap((a) => {
            const ref = AttachmentRef.safeParse(a);
            return ref.success ? [ref.data] : [];
          })
        : [];
      if (text !== "" || refs.length > 0) drafts[id] = { text, attachments: refs, at };
    }
    return drafts;
  } catch {
    return {};
  }
}

export function readDraft(threadId: string, storage = local()): Draft {
  const saved = storage ? load(storage)[threadId] : undefined;
  return saved ? { text: saved.text, attachments: saved.attachments } : EMPTY;
}

/** Saves part of the thread's draft; one with no text and no attachments is forgotten. */
export function writeDraft(
  threadId: string,
  change: Partial<Draft>,
  storage = local(),
  now = Date.now(),
): void {
  if (!storage) return;
  const drafts = load(storage);
  const before = drafts[threadId] ?? { ...EMPTY, at: now };
  const next: Saved = { ...before, ...change, at: now };
  const same =
    next.text === before.text &&
    JSON.stringify(next.attachments) === JSON.stringify(before.attachments);
  if (same) return;
  if (next.text === "" && next.attachments.length === 0) delete drafts[threadId];
  else drafts[threadId] = next;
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
