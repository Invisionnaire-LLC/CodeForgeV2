import { idSchemas, ThreadId } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { createIdGenerator } from "./ids.ts";
import { createFakeClock } from "./time.ts";

const zeroRandom = (bytes: Uint8Array) => bytes.fill(0);
const maxRandom = (bytes: Uint8Array) => bytes.fill(0xff);

describe("createIdGenerator", () => {
  it("produces ids every prefixed schema accepts", () => {
    const ids = createIdGenerator(createFakeClock());
    for (const kind of Object.keys(idSchemas) as (keyof typeof idSchemas)[]) {
      expect(idSchemas[kind].safeParse(ids.next(kind)).success, kind).toBe(true);
    }
  });

  it("encodes the clock time in the first 48 bits", () => {
    const clock = createFakeClock(0x0190b3a57c1e);
    const id = createIdGenerator(clock, zeroRandom).next("thread");
    expect(id.startsWith("thr_0190b3a5-7c1e-7")).toBe(true);
  });

  it("sorts in creation order within one millisecond", () => {
    const ids = createIdGenerator(createFakeClock());
    const made = Array.from({ length: 5000 }, () => ids.next("item"));
    expect([...made].sort()).toEqual(made);
    expect(new Set(made).size).toBe(made.length);
  });

  it("stays ordered when the clock steps backwards", () => {
    const clock = createFakeClock(1_000_000);
    const ids = createIdGenerator(clock);
    const first = ids.next("run");
    clock.set(500_000);
    const second = ids.next("run");
    expect(second > first).toBe(true);
  });

  it("borrows the next millisecond when the counter overflows", () => {
    const clock = createFakeClock(1_000_000);
    const ids = createIdGenerator(clock, maxRandom);
    const made = Array.from({ length: 5000 }, () => ids.next("job"));
    expect([...made].sort()).toEqual(made);
    expect(new Set(made).size).toBe(made.length);
    for (const id of made) expect(idSchemas.job.safeParse(id).success).toBe(true);
    const lastTimeHex = made.at(-1)?.slice(4, 17).replace("-", "");
    expect(Number.parseInt(lastTimeHex ?? "", 16)).toBe(1_000_001);
  });

  it("returns a value typed and valid as its kind", () => {
    const id = createIdGenerator(createFakeClock()).next("thread");
    expect(ThreadId.parse(id)).toBe(id);
  });
});
