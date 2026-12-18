import { mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createPriceSource, PRICES_URL } from "./prices.ts";

const DAY = 86_400_000;
const document = (input: number) =>
  JSON.stringify({ m: { input_cost_per_token: input, output_cost_per_token: 1 } });
const answer = (body: string, ok = true) =>
  ({ ok, status: ok ? 200 : 500, text: async () => body }) as Response;

function setup(fetched: () => Promise<Response>) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "prices-")), "model-prices.json");
  const state = { now: Date.now(), calls: [] as string[], errors: 0 };
  const source = createPriceSource({
    file,
    now: () => state.now,
    fetch: ((url: string) => {
      state.calls.push(url);
      return fetched();
    }) as unknown as typeof fetch,
    onError: () => {
      state.errors += 1;
    },
  });
  return { file, state, source };
}

describe("model prices (decision 229)", () => {
  it("fetches the table once a day and keeps a copy on disk", async () => {
    let price = 1;
    const { file, state, source } = setup(async () => answer(document(price)));
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(1);
    expect(state.calls).toEqual([PRICES_URL]);
    expect(readFileSync(file, "utf8")).toBe(document(1));
    price = 2;
    state.now += DAY - 1000;
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(1);
    state.now += 2000;
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(2);
    expect(state.calls.length).toBe(2);
  });

  it("starts from the copy on disk without asking again", async () => {
    const { file, state, source } = setup(async () => answer(document(9)));
    writeFileSync(file, document(3));
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(3);
    expect(state.calls).toEqual([]);
  });

  it("can show saved prices while a slow daily update finishes", async () => {
    let finish!: (value: Response) => void;
    const response = new Promise<Response>((resolve) => {
      finish = resolve;
    });
    const { file, state, source } = setup(() => response);
    writeFileSync(file, document(3));
    state.now += 2 * DAY;
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(3);
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(3);
    finish(answer(document(9)));
    await vi.waitFor(async () =>
      expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(9),
    );
    expect(state.calls).toEqual([PRICES_URL]);
  });

  it("keeps an old copy when the fetch fails, and waits before trying again", async () => {
    const { file, state, source } = setup(async () => answer("", false));
    writeFileSync(file, document(3));
    const old = new Date(Date.now() - 3 * DAY);
    utimesSync(file, old, old);
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(3);
    expect((await source.table()).get("m")?.sheets.get("standard@0")?.input).toBe(3);
    expect([state.calls.length, state.errors]).toEqual([1, 1]);
    state.now += 11 * 60_000;
    await source.table();
    expect(state.calls.length).toBe(2);
    expect(readFileSync(file, "utf8")).toBe(document(3));
  });

  it("gives an empty table when there is none, and refuses an answer with no prices", async () => {
    const { file, state, source } = setup(async () => answer("{}"));
    expect((await source.table()).size).toBe(0);
    expect(state.errors).toBe(1);
    expect(() => readFileSync(file)).toThrow();
  });
});
