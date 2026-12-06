import { createHash, randomBytes, randomInt } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  DeviceId,
  DeviceView,
  ErrorCode,
  PairingView,
  RuntimeMode,
  Scope,
} from "@codeforge/contracts";
import type { Clock, IdGenerator, Logger } from "@codeforge/shared";

/** Who is on the other end of a connection, and what it may do (08). */
export interface DeviceContext {
  deviceId: DeviceId;
  label: string;
  kind: "local" | "paired";
  scopes: readonly Scope[];
  modeCeiling: RuntimeMode;
}

export class AuthError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

export const ALL_SCOPES: readonly Scope[] = ["read", "run", "files-write", "terminal", "admin"];
const MODE_RANK: Record<RuntimeMode, number> = { supervised: 0, "auto-edit": 1, "full-access": 2 };

/** Whether a mode is at or below a ceiling. */
export const withinCeiling = (mode: RuntimeMode, ceiling: RuntimeMode) =>
  MODE_RANK[mode] <= MODE_RANK[ceiling];

/** The desktop app and browsers signed in on this computer share one device row. */
export const LOCAL_DEVICE_ID = "dev_00000000-0000-7000-8000-000000000001" as DeviceId;

const TICKET_TTL_MS = 30_000;
/** Unambiguous characters: no 0/O, 1/I/L. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const secret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
/** Codes are typed by hand: case and separators do not matter. */
const normalizeCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

function newCode(): string {
  let code = "";
  for (let i = 0; i < 10; i += 1) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return `${code.slice(0, 5)}-${code.slice(5)}`;
}

type Row = Record<string, unknown>;

export interface Auth {
  /** A fresh token for the local device (desktop shell, or `serve` printing a local link). */
  rotateLocalToken(): string;
  authenticate(token: string | undefined): DeviceContext | null;
  /** Re-reads the device: scopes and revocation take effect on the next call (08). */
  refresh(deviceId: DeviceId): DeviceContext | null;
  issueTicket(device: DeviceContext): string;
  consumeTicket(ticket: string | null): DeviceContext | null;
  createPairing(input: {
    by: DeviceContext | null;
    label?: string | undefined;
    scopes: readonly Scope[];
    modeCeiling: RuntimeMode;
    ttlSeconds: number;
  }): PairingView & { code: string };
  cancelPairing(pairingId: string): void;
  redeem(code: string, label: string, client: string): { token: string; deviceId: DeviceId };
  list(current: DeviceId | null): { devices: DeviceView[]; pairings: PairingView[] };
  setScopes(
    by: DeviceContext,
    deviceId: DeviceId,
    scopes: readonly Scope[],
    ceiling: RuntimeMode,
  ): void;
  revoke(by: DeviceContext | null, deviceId: DeviceId): void;
  onRevoked(listener: (deviceId: DeviceId) => void): () => void;
}

/**
 * Devices, pairing and connection tickets (08). Kept outside the event log so tokens and codes
 * never reach it; every change is logged (without secrets).
 */
export function createAuth(deps: {
  db: DatabaseSync;
  clock: Clock;
  ids: IdGenerator;
  logger: Logger;
}): Auth {
  const { db, clock, logger } = deps;
  const tickets = new Map<string, { device: DeviceContext; expiresAt: number }>();
  const failures = new Map<string, { count: number; until: number; windowStart: number }>();
  const revokedListeners = new Set<(deviceId: DeviceId) => void>();

  const toContext = (r: Row): DeviceContext => ({
    deviceId: r.id as DeviceId,
    label: String(r.label),
    kind: r.kind as "local" | "paired",
    scopes: JSON.parse(String(r.scopes)) as Scope[],
    modeCeiling: r.mode_ceiling as RuntimeMode,
  });

  const deviceRow = (id: DeviceId) =>
    db.prepare("SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL").get(id) as
      | Row
      | undefined;

  const assertGrantable = (
    by: DeviceContext | null,
    scopes: readonly Scope[],
    ceiling: RuntimeMode,
  ) => {
    if (!by) return; // the server's own CLI (`pair`) acts as the machine's owner
    // A grant can only narrow: minting needs every scope and the ceiling it hands out (08).
    if (!scopes.every((s) => by.scopes.includes(s)) || !withinCeiling(ceiling, by.modeCeiling)) {
      throw new AuthError("scope_not_held", "You can only grant scopes and modes you hold.");
    }
  };

  /** Pairing and token failures: 5 per minute per client, then a one-minute lockout (08). */
  const limited = (client: string) => {
    const now = clock.now();
    const entry = failures.get(client);
    return entry !== undefined && entry.until > now;
  };
  const fail = (client: string) => {
    const now = clock.now();
    const entry = failures.get(client) ?? { count: 0, until: 0, windowStart: now };
    if (now - entry.windowStart > 60_000) {
      entry.count = 0;
      entry.windowStart = now;
    }
    entry.count += 1;
    if (entry.count >= 5) entry.until = now + 60_000;
    failures.set(client, entry);
  };

  const pairingView = (r: Row): PairingView => ({
    id: String(r.id),
    label: (r.label ?? null) as string | null,
    scopes: JSON.parse(String(r.scopes)) as Scope[],
    modeCeiling: r.mode_ceiling as RuntimeMode,
    expiresAt: Number(r.expires_at),
  });

  return {
    rotateLocalToken() {
      const token = secret("cfd");
      const now = clock.now();
      db.prepare(
        `INSERT INTO devices (id, label, kind, token_hash, scopes, mode_ceiling, created_at)
         VALUES (?, 'This computer', 'local', ?, ?, 'full-access', ?)
         ON CONFLICT (id) DO UPDATE SET token_hash = excluded.token_hash, revoked_at = NULL`,
      ).run(LOCAL_DEVICE_ID, sha256(token), JSON.stringify(ALL_SCOPES), now);
      return token;
    },
    authenticate(token) {
      if (!token) return null;
      const r = db
        .prepare("SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL")
        .get(sha256(token)) as Row | undefined;
      if (!r) return null;
      db.prepare("UPDATE devices SET last_seen_at = ? WHERE id = ?").run(clock.now(), String(r.id));
      return toContext(r);
    },
    refresh(deviceId) {
      const r = deviceRow(deviceId);
      return r ? toContext(r) : null;
    },
    issueTicket(device) {
      const now = clock.now();
      for (const [key, t] of tickets) if (t.expiresAt <= now) tickets.delete(key);
      const ticket = secret("cft");
      tickets.set(ticket, { device, expiresAt: now + TICKET_TTL_MS });
      return ticket;
    },
    consumeTicket(ticket) {
      if (!ticket) return null;
      const entry = tickets.get(ticket);
      // Single use: a ticket opens one socket, once.
      tickets.delete(ticket);
      if (!entry || entry.expiresAt <= clock.now()) return null;
      return this.refresh(entry.device.deviceId);
    },
    createPairing({ by, label, scopes, modeCeiling, ttlSeconds }) {
      assertGrantable(by, scopes, modeCeiling);
      const code = newCode();
      const now = clock.now();
      const id = `pair_${randomBytes(8).toString("hex")}`;
      const expiresAt = now + ttlSeconds * 1000;
      db.prepare(
        `INSERT INTO pairings (id, code_hash, label, scopes, mode_ceiling, created_by, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        sha256(normalizeCode(code)),
        label ?? null,
        JSON.stringify(scopes),
        modeCeiling,
        by?.deviceId ?? null,
        now,
        expiresAt,
      );
      logger.info("pairing offer created", {
        pairingId: id,
        scopes,
        modeCeiling,
        by: by?.deviceId,
      });
      return { id, label: label ?? null, scopes: [...scopes], modeCeiling, expiresAt, code };
    },
    cancelPairing(pairingId) {
      db.prepare("UPDATE pairings SET cancelled_at = ? WHERE id = ? AND redeemed_at IS NULL").run(
        clock.now(),
        pairingId,
      );
    },
    redeem(code, label, client) {
      if (limited(client)) {
        throw new AuthError("rate_limited", "Too many attempts. Wait a minute and try again.");
      }
      const now = clock.now();
      const r = db
        .prepare("SELECT * FROM pairings WHERE code_hash = ?")
        .get(sha256(normalizeCode(code))) as Row | undefined;
      if (!r || r.redeemed_at !== null || r.cancelled_at !== null) {
        fail(client);
        logger.warn("pairing code rejected", { client });
        throw new AuthError("pairing_invalid", "That pairing code is not valid.");
      }
      if (Number(r.expires_at) <= now) {
        fail(client);
        throw new AuthError("pairing_expired", "That pairing code has expired. Create a new one.");
      }
      const token = secret("cfd");
      const deviceId = deps.ids.next("device");
      db.exec("BEGIN IMMEDIATE");
      try {
        // Single use, even under a race: only the first redemption marks the offer.
        const marked = db
          .prepare(
            "UPDATE pairings SET redeemed_at = ?, device_id = ? WHERE id = ? AND redeemed_at IS NULL",
          )
          .run(now, deviceId, String(r.id));
        if (Number(marked.changes) !== 1)
          throw new AuthError("pairing_invalid", "That pairing code was already used.");
        db.prepare(
          `INSERT INTO devices (id, label, kind, token_hash, scopes, mode_ceiling, created_at, last_seen_at)
           VALUES (?, ?, 'paired', ?, ?, ?, ?, ?)`,
        ).run(deviceId, label, sha256(token), String(r.scopes), String(r.mode_ceiling), now, now);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      failures.delete(client);
      logger.info("device paired", { deviceId, label, pairingId: r.id });
      return { token, deviceId };
    },
    list(current) {
      const now = clock.now();
      const devices = (
        db
          .prepare("SELECT * FROM devices WHERE revoked_at IS NULL ORDER BY created_at")
          .all() as Row[]
      ).map((r) => ({
        ...toContext(r),
        scopes: [...toContext(r).scopes],
        id: r.id as DeviceId,
        createdAt: Number(r.created_at),
        lastSeenAt: r.last_seen_at === null ? null : Number(r.last_seen_at),
        current: r.id === current,
      }));
      const pairings = (
        db
          .prepare(
            "SELECT * FROM pairings WHERE redeemed_at IS NULL AND cancelled_at IS NULL AND expires_at > ? ORDER BY created_at",
          )
          .all(now) as Row[]
      ).map(pairingView);
      return {
        devices: devices.map(({ deviceId: _d, ...d }) => d satisfies DeviceView),
        pairings,
      };
    },
    setScopes(by, deviceId, scopes, ceiling) {
      if (by.deviceId === deviceId) {
        throw new AuthError("cannot_modify_self", "A device cannot change its own access.");
      }
      assertGrantable(by, scopes, ceiling);
      if (!deviceRow(deviceId)) throw new AuthError("not_found", "No such device.");
      db.prepare("UPDATE devices SET scopes = ?, mode_ceiling = ? WHERE id = ?").run(
        JSON.stringify(scopes),
        ceiling,
        deviceId,
      );
      logger.info("device access changed", { deviceId, scopes, ceiling, by: by.deviceId });
    },
    revoke(by, deviceId) {
      if (by?.deviceId === deviceId) {
        throw new AuthError("cannot_modify_self", "A device cannot revoke itself.");
      }
      const changed = db
        .prepare(
          "UPDATE devices SET revoked_at = ?, token_hash = NULL WHERE id = ? AND revoked_at IS NULL",
        )
        .run(clock.now(), deviceId);
      if (Number(changed.changes) === 0) throw new AuthError("not_found", "No such device.");
      for (const [key, t] of tickets) if (t.device.deviceId === deviceId) tickets.delete(key);
      logger.info("device revoked", { deviceId, by: by?.deviceId ?? "cli" });
      for (const listener of revokedListeners) listener(deviceId);
    },
    onRevoked(listener) {
      revokedListeners.add(listener);
      return () => revokedListeners.delete(listener);
    },
  };
}
