interface Account {
  id: string;
  kind: string;
  enabled: boolean;
  available: boolean;
  sortOrder: number;
  limits: readonly { exceeded: boolean; resetAt: number | null }[];
}

/** An account whose reached limit has not reset yet (05 rule 17). */
const outOfUsage = (account: Account, now: number) =>
  account.limits.some((l) => l.exceeded && (l.resetAt === null || l.resetAt > now));

/**
 * The account a run stopped by a usage limit can go on with now (decision 264): another account
 * that is on, available and not limited itself, of the same provider first, since it continues
 * the conversation as it is; else another provider's, which starts over with a summary.
 */
export function retryAccount<A extends Account>(
  currentId: string,
  accounts: readonly A[],
  now: number,
): A | null {
  const current = accounts.find((a) => a.id === currentId);
  const usable = accounts
    .filter(
      (a) =>
        a.id !== currentId &&
        a.enabled &&
        a.available &&
        a.kind !== "replay" &&
        !outOfUsage(a, now),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder);
  return usable.find((a) => a.kind === current?.kind) ?? usable[0] ?? null;
}
