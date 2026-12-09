/**
 * Providers whose conversations CodeForge carries between config folders: each keeps a
 * conversation as one file the server can copy into another account's folder before it resumes
 * there (decision 263).
 */
const CARRIED_KINDS: ReadonlySet<string> = new Set(["claude", "codex"]);

/** Providers whose config folder is the account's own (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`). */
export const HOME_KINDS: ReadonlySet<string> = new Set(["claude", "codex"]);

interface AccountHome {
  kind: string;
  homeDir: string | null;
}

/**
 * The folder an account's CLI keeps its files in, as a key: two accounts with one key share a
 * sign-in and a history. Null is the CLI's default folder (the server stores the default as null).
 * Letter case and trailing separators do not make two folders.
 */
export function homeKey(account: AccountHome): string {
  return `${account.kind}:${(account.homeDir ?? "").replace(/[\\/]+$/, "").toLowerCase()}`;
}

/**
 * Whether a thread moved from one account to another continues its conversation (S42). The same
 * provider continues it: from the same folder as it is, from another folder by carrying the
 * conversation's file there. Another provider starts fresh with a summary.
 */
export function continuesConversation(from: AccountHome, to: AccountHome): boolean {
  if (from.kind !== to.kind) return false;
  return CARRIED_KINDS.has(from.kind) || homeKey(from) === homeKey(to);
}
