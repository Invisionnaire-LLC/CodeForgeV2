/** The parts of a thread the sidebar's lists are built from. */
interface Listed {
  id: string;
  lastActivityAt: number;
  settledAt: number | null;
  /** The thread whose agent started this one (decision 381). */
  parentThreadId?: string | null;
}

/** How many settled threads the shelf lists at first, and how many more each step adds. */
export const SETTLED_FIRST = 10;
export const SETTLED_STEP = 25;

/**
 * A project's threads as the sidebar lists them: the ones in play, latest activity first, and
 * the ones the user put away, latest settled first (decision 214).
 */
export function splitSettled<T extends Listed>(threads: readonly T[]): { open: T[]; settled: T[] } {
  const open = threads
    .filter((thread) => thread.settledAt === null)
    .sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  const settled = threads
    .filter((thread) => thread.settledAt !== null)
    .sort((a, b) => (b.settledAt ?? 0) - (a.settledAt ?? 0));
  return { open, settled };
}

/**
 * The sidebar's lists (decision 224): each project's threads in play, latest activity first,
 * and one shelf for the settled threads of every project, latest settled first.
 */
export function sidebarLists<T extends Listed & { projectId: string }>(
  threads: readonly T[],
): { inPlay: Map<string, T[]>; settled: T[] } {
  const { open, settled } = splitSettled(threads);
  const inPlay = new Map<string, T[]>();
  for (const thread of open) {
    const list = inPlay.get(thread.projectId) ?? [];
    list.push(thread);
    inPlay.set(thread.projectId, list);
  }
  for (const [id, list] of inPlay) inPlay.set(id, underParents(list));
  return { inPlay, settled };
}

/**
 * A list with the threads an agent started right under the thread that started them, in the
 * list's order (decision 381). One whose parent is not in the list keeps its own place.
 */
export function underParents<T extends Listed>(list: readonly T[]): T[] {
  const ids = new Set(list.map((thread) => thread.id));
  const nested = (thread: T) => Boolean(thread.parentThreadId && ids.has(thread.parentThreadId));
  const children = new Map<string, T[]>();
  for (const thread of list) {
    if (!nested(thread)) continue;
    const key = thread.parentThreadId as string;
    children.set(key, [...(children.get(key) ?? []), thread]);
  }
  return list
    .filter((thread) => !nested(thread))
    .flatMap((thread) => [thread, ...(children.get(thread.id) ?? [])]);
}

/**
 * The settled threads a shelf shows: none while it is closed, except the open thread so the
 * page on screen is never missing from the list; the first `limit` while it is open, and the
 * open thread too if it lies further down.
 */
export function shelfRows<T extends Listed>(
  settled: readonly T[],
  options: { expanded: boolean; limit: number; activeId?: string | undefined },
): T[] {
  const active = settled.find((thread) => thread.id === options.activeId);
  if (!options.expanded) return active ? [active] : [];
  const rows = settled.slice(0, options.limit);
  return active && !rows.includes(active) ? [...rows, active] : rows;
}

/**
 * Where to go after settling the thread on screen: the next thread down the list, else the one
 * above it; none when it was the only one.
 */
export function afterSettle<T extends { id: string }>(
  ordered: readonly T[],
  settledId: string,
): T | undefined {
  const at = ordered.findIndex((thread) => thread.id === settledId);
  if (at === -1) return undefined;
  return ordered[at + 1] ?? ordered[at - 1];
}
