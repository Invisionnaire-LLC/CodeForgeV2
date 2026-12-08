/**
 * The earlier list when the new one holds the same entries, else the new one. A memoized
 * component given the earlier list skips its render.
 */
export function keepSame<T>(
  before: readonly T[] | undefined,
  next: T[],
  same: (a: T, b: T) => boolean,
): T[] {
  if (!before || before.length !== next.length) return next;
  for (let i = 0; i < next.length; i++) {
    if (!same(before[i] as T, next[i] as T)) return next;
  }
  return before as T[];
}
