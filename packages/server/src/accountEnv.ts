import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AccountEnvEntry } from "@codeforge/contracts";

/**
 * Variables set on an account for its CLI (decision 292): a gateway's address, its token, model
 * names. Kept in their own table, outside the event log, so a secret value is never in an event, a
 * snapshot or a reply to a client. Only the server reads values, to start the account's CLI.
 */
export interface AccountEnv {
  /** What a client may see: every name, and the value of those that are not secret. */
  view(instanceId: string): AccountEnvEntry[];
  /**
   * Replaces the account's variables. A secret entry whose value is null keeps the value stored
   * under that name; any other entry needs its value.
   */
  set(instanceId: string, entries: readonly AccountEnvEntry[]): void;
  /** Every value, for the account's CLI. */
  values(instanceId: string): Record<string, string>;
  /** Changes when any value changes, without carrying a value (for rebuilding adapters). */
  digest(instanceId: string): string;
  /** Drops the variables of accounts that no longer exist. */
  prune(keep: ReadonlySet<string>): void;
}

export class AccountEnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountEnvError";
  }
}

/** Names an account cannot set: the config folder is the account's own setting, and CodeForge's. */
const RESERVED = /^(CLAUDE_CONFIG_DIR|CODEX_HOME|CODEFORGE_.*)$/i;

interface Row {
  name: string;
  value: string;
  secret: number;
}

export function createAccountEnv(db: DatabaseSync): AccountEnv {
  const rows = (instanceId: string) =>
    db
      .prepare("SELECT name, value, secret FROM account_env WHERE instance_id = ? ORDER BY name")
      .all(instanceId) as unknown as Row[];
  return {
    view: (instanceId) =>
      rows(instanceId).map((r) => ({
        name: r.name,
        value: r.secret ? null : r.value,
        secret: r.secret === 1,
      })),
    set(instanceId, entries) {
      const stored = new Map(rows(instanceId).map((r) => [r.name, r]));
      const seen = new Set<string>();
      const next: Row[] = [];
      for (const entry of entries) {
        const name = entry.name.trim();
        if (RESERVED.test(name)) throw new AccountEnvError(`${name} cannot be set on an account.`);
        if (seen.has(name.toUpperCase())) throw new AccountEnvError(`${name} is listed twice.`);
        seen.add(name.toUpperCase());
        const kept = entry.value === null && entry.secret ? stored.get(name) : undefined;
        const value = entry.value ?? kept?.value;
        if (value === undefined) throw new AccountEnvError(`${name} needs a value.`);
        next.push({ name, value, secret: entry.secret ? 1 : 0 });
      }
      db.exec("BEGIN");
      try {
        db.prepare("DELETE FROM account_env WHERE instance_id = ?").run(instanceId);
        const insert = db.prepare(
          "INSERT INTO account_env (instance_id, name, value, secret) VALUES (?, ?, ?, ?)",
        );
        for (const row of next) insert.run(instanceId, row.name, row.value, row.secret);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    values: (instanceId) => Object.fromEntries(rows(instanceId).map((r) => [r.name, r.value])),
    digest(instanceId) {
      const all = rows(instanceId);
      if (all.length === 0) return "";
      return createHash("sha256").update(JSON.stringify(all)).digest("hex").slice(0, 16);
    },
    prune(keep) {
      const ids = db.prepare("SELECT DISTINCT instance_id AS id FROM account_env").all() as {
        id: string;
      }[];
      const drop = db.prepare("DELETE FROM account_env WHERE instance_id = ?");
      for (const { id } of ids) if (!keep.has(id)) drop.run(id);
    },
  };
}
