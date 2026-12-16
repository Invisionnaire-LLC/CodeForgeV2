import {
  type ArtifactFormat,
  ArtifactPayload,
  type ItemView,
  type ThreadId,
} from "@codeforge/contracts";
import { create } from "zustand";
import { pagePayload } from "../components/pageBridge.ts";

/**
 * Something open beside the chat (decision 360): an artifact at one of its versions, or a page
 * `show_page` drew in the thread, which has none.
 */
export interface OpenArtifact {
  /** The artifact's id, or the item's for a page without versions. */
  id: string;
  title: string;
  format: ArtifactFormat;
  page: string;
  version: number | null;
}

/** What a thread's item opens beside the chat; null when it shows no page. */
export function artifactOf(item: ItemView): OpenArtifact | null {
  if (item.kind !== "page") return null;
  const saved = ArtifactPayload.safeParse(item.payload);
  if (saved.success) {
    const { artifact, title, format, page, version } = saved.data;
    return { id: artifact, title, format, page, version };
  }
  const named = pagePayload(item.payload);
  return named && { id: item.id, ...named, format: "html", version: null };
}

/** The versions of artifacts among a thread's items, oldest first. */
export function savedVersions(items: Readonly<Record<string, ItemView>>): OpenArtifact[] {
  return Object.values(items)
    .filter((item) => item.kind === "page")
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap((item) => artifactOf(item) ?? [])
    .filter((artifact) => artifact.version !== null);
}

export const CHAT_WIDTH = { least: 300, start: 400, most: 760 } as const;
const WIDTH_KEY = "codeforge.artifactChatWidth";

export function clampChatWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return CHAT_WIDTH.start;
  return Math.round(Math.min(CHAT_WIDTH.most, Math.max(CHAT_WIDTH.least, width)));
}

interface ArtifactsState {
  /** The thread whose artifacts are open; any other thread shows its board. */
  threadId: ThreadId | null;
  tabs: OpenArtifact[];
  active: string | null;
  /** The artifact fills the window: the sidebar and the chat step aside. */
  full: boolean;
  /** The chat's width beside an artifact, this device's. */
  chatWidth: number;
  open(threadId: ThreadId, artifact: OpenArtifact): void;
  /** A version just saved: a new artifact opens by itself, a later version only where it is open. */
  arrived(threadId: ThreadId, artifact: OpenArtifact): void;
  closeTab(id: string): void;
  close(): void;
  setFull(full: boolean): void;
  setChatWidth(width: number): void;
}

/** The artifacts open beside the chat. While there are any they stand in for the board. */
export const useArtifacts = create<ArtifactsState>((set, get) => ({
  threadId: null,
  tabs: [],
  active: null,
  full: false,
  chatWidth: clampChatWidth(
    typeof localStorage === "undefined" ? 0 : Number(localStorage.getItem(WIDTH_KEY)),
  ),
  open(threadId, artifact) {
    const kept = get().threadId === threadId ? get().tabs : [];
    const tabs = kept.some((tab) => tab.id === artifact.id)
      ? kept.map((tab) => (tab.id === artifact.id ? artifact : tab))
      : [...kept, artifact];
    set({ threadId, tabs, active: artifact.id });
  },
  arrived(threadId, artifact) {
    const { threadId: shown, tabs, open } = get();
    if (artifact.version === 1) open(threadId, artifact);
    else if (shown === threadId && tabs.some((tab) => tab.id === artifact.id)) {
      set({ tabs: tabs.map((tab) => (tab.id === artifact.id ? artifact : tab)) });
    }
  },
  closeTab(id) {
    const { tabs, active, close } = get();
    const at = tabs.findIndex((tab) => tab.id === id);
    const left = tabs.filter((tab) => tab.id !== id);
    if (left.length === 0) return close();
    const next = left[Math.min(at, left.length - 1)]?.id ?? null;
    set({ tabs: left, active: active === id ? next : active });
  },
  close: () => set({ threadId: null, tabs: [], active: null, full: false }),
  setFull: (full) => set({ full }),
  setChatWidth(width) {
    const chatWidth = clampChatWidth(width);
    localStorage.setItem(WIDTH_KEY, String(chatWidth));
    set({ chatWidth });
  },
}));

const FILES: Readonly<Record<ArtifactFormat, { ending: string; type: string }>> = {
  html: { ending: "html", type: "text/html" },
  markdown: { ending: "md", type: "text/markdown" },
  csv: { ending: "csv", type: "text/csv" },
};

/** The file an artifact is downloaded as, named after its title. */
export function fileOf(title: string, format: ArtifactFormat): { name: string; type: string } {
  const { ending, type } = FILES[format];
  const name = title
    .trim()
    // biome-ignore lint/suspicious/noControlCharactersInRegex: no file name may hold them
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/^[.\s-]+|[.\s-]+$/g, "")
    .slice(0, 80);
  return { name: `${name || "artifact"}.${ending}`, type };
}
