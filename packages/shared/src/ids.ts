import { type IdKind, type IdOf, idPrefixes } from "@codeforge/contracts";
import type { Clock } from "./time.ts";

export type RandomSource = (bytes: Uint8Array) => void;

export interface IdGenerator {
  next<K extends IdKind>(kind: K): IdOf<K>;
}

// Web Crypto is global in browsers and Node; declared here because shared has no DOM or Node types.
declare const crypto: { getRandomValues(array: Uint8Array): Uint8Array };

const cryptoRandom: RandomSource = (bytes) => {
  crypto.getRandomValues(bytes);
};

const MAX_COUNTER = 0xfff;

/**
 * UUIDv7 (RFC 9562) with a 12-bit counter in `rand_a`, so ids from one generator sort in
 * creation order even within a millisecond or when the clock steps backwards.
 */
export function createIdGenerator(clock: Clock, random: RandomSource = cryptoRandom): IdGenerator {
  let lastMs = -1;
  let counter = 0;
  const bytes = new Uint8Array(16);

  function uuidV7(): string {
    let ms = clock.now();
    random(bytes);
    if (ms > lastMs) {
      // Seed the counter low so a millisecond has room for many ids before it overflows.
      counter = (((bytes[6] ?? 0) & 0x0f) << 4) | ((bytes[7] ?? 0) >> 4);
    } else {
      ms = lastMs;
      counter += 1;
      if (counter > MAX_COUNTER) {
        ms += 1;
        counter = 0;
      }
    }
    lastMs = ms;

    let t = ms;
    for (let i = 5; i >= 0; i -= 1) {
      bytes[i] = t % 256;
      t = Math.floor(t / 256);
    }
    bytes[6] = 0x70 | (counter >> 8);
    bytes[7] = counter & 0xff;
    bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);

    let hex = "";
    for (const b of bytes) hex += b.toString(16).padStart(2, "0");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  return {
    next(kind) {
      // The only place a branded id is minted from raw parts; the format is tested against the schema.
      return `${idPrefixes[kind]}_${uuidV7()}` as IdOf<typeof kind>;
    },
  };
}
