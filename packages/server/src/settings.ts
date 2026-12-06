import type { DatabaseSync } from "node:sqlite";
import { defaultEnvironmentSettings, EnvironmentSettings } from "@codeforge/contracts";
import { ServiceError } from "./services/errors.ts";

export interface Settings {
  /** Every key, stored values over the defaults (14). */
  get(): EnvironmentSettings;
  /** Validates every key first: an unknown key or a bad value changes nothing. */
  set(values: Record<string, unknown>): EnvironmentSettings;
}

/**
 * Server-wide settings the user changed, one row per key (14, settings keys). Unknown keys left
 * by a newer version are ignored on read, so a downgrade still starts.
 */
export function createSettings(db: DatabaseSync): Settings {
  const shape = EnvironmentSettings.shape;
  const known = (key: string): key is keyof typeof shape => Object.hasOwn(shape, key);
  let cached: EnvironmentSettings | null = null;

  function read(): EnvironmentSettings {
    const stored: Record<string, unknown> = {};
    for (const row of db.prepare("SELECT key, value FROM settings").all() as {
      key: string;
      value: string;
    }[]) {
      if (!known(row.key)) continue;
      try {
        const value = JSON.parse(row.value) as unknown;
        // A value this version cannot read falls back to the default.
        if (shape[row.key].safeParse(value).success) stored[row.key] = value;
      } catch {}
    }
    return EnvironmentSettings.parse({ ...defaultEnvironmentSettings, ...stored });
  }

  return {
    get() {
      cached ??= read();
      return cached;
    },
    set(values) {
      const checked: [string, unknown][] = [];
      for (const [key, value] of Object.entries(values)) {
        if (!known(key)) throw new ServiceError("setting_unknown", `There is no setting "${key}".`);
        const parsed = shape[key].safeParse(value);
        if (!parsed.success) {
          throw new ServiceError("setting_invalid", `That value does not fit "${key}".`);
        }
        checked.push([key, parsed.data]);
      }
      const upsert = db.prepare(
        "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      );
      db.exec("BEGIN");
      try {
        for (const [key, value] of checked) upsert.run(key, JSON.stringify(value));
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      cached = read();
      return cached;
    },
  };
}
