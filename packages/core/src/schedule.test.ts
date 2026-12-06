import type { ScheduleRecurrence } from "@codeforge/contracts";
import { describe, expect, it } from "vitest";
import { nextRunAfter } from "./schedule.ts";

const utc = (iso: string) => Date.parse(iso);
const weekdays = [1, 2, 3, 4, 5];
const daily = (time: string, days: number[]): ScheduleRecurrence => ({ kind: "daily", time, days });

describe("nextRunAfter (scheduled tasks, M8)", () => {
  it("a one-time schedule runs at its time, then never", () => {
    const at = utc("2026-06-01T12:00:00Z");
    const once = { kind: "once", at } as const;
    expect(nextRunAfter(once, "UTC", at - 1, at - 1)).toBe(at);
    expect(nextRunAfter(once, "UTC", at, at)).toBeNull();
  });

  it("an interval keeps its rhythm from the last planned run, skipping missed ones", () => {
    const anchor = utc("2026-06-01T12:00:00Z");
    const every = { kind: "interval", everyMinutes: 30 } as const;
    expect(nextRunAfter(every, "UTC", anchor, anchor)).toBe(anchor + 30 * 60_000);
    // The server was off for 2 h 10 min: the next run is back on the half hour, not 30 min later.
    expect(nextRunAfter(every, "UTC", anchor + 130 * 60_000, anchor)).toBe(anchor + 150 * 60_000);
  });

  it("daily runs at the wall-clock time in its zone, on its days only", () => {
    const nineWeekdays = daily("09:00", weekdays);
    // Friday 2026-06-05 10:00 in Paris (08:00Z): the next weekday is Monday the 8th, 09:00 CEST.
    expect(nextRunAfter(nineWeekdays, "Europe/Paris", utc("2026-06-05T08:00:00Z"), 0)).toBe(
      utc("2026-06-08T07:00:00Z"),
    );
    // Before today's time: today.
    expect(nextRunAfter(nineWeekdays, "Europe/Paris", utc("2026-06-05T06:00:00Z"), 0)).toBe(
      utc("2026-06-05T07:00:00Z"),
    );
    // The same instant in Tokyo is already Friday evening there.
    expect(nextRunAfter(nineWeekdays, "Asia/Tokyo", utc("2026-06-05T08:00:00Z"), 0)).toBe(
      utc("2026-06-08T00:00:00Z"),
    );
  });

  it("stays on the wall clock across daylight-saving changes", () => {
    const nine = daily("09:00", [0, 1, 2, 3, 4, 5, 6]);
    // Paris moves to summer time on Sunday 2026-03-29: 09:00 is 08:00Z before, 07:00Z after.
    expect(nextRunAfter(nine, "Europe/Paris", utc("2026-03-28T09:00:00Z"), 0)).toBe(
      utc("2026-03-29T07:00:00Z"),
    );
    expect(nextRunAfter(nine, "Europe/Paris", utc("2026-03-27T09:00:00Z"), 0)).toBe(
      utc("2026-03-28T08:00:00Z"),
    );
  });

  it("a time skipped by the spring change runs just after it; a repeated one runs the first time", () => {
    const at = (time: string) => daily(time, [0]);
    // New York, Sunday 2026-03-08: 02:00 EST jumps to 03:00 EDT, so 02:30 runs at 03:30 EDT.
    expect(nextRunAfter(at("02:30"), "America/New_York", utc("2026-03-07T12:00:00Z"), 0)).toBe(
      utc("2026-03-08T07:30:00Z"),
    );
    // New York, Sunday 2026-11-01: 01:30 happens twice; the first is 01:30 EDT.
    expect(nextRunAfter(at("01:30"), "America/New_York", utc("2026-10-31T12:00:00Z"), 0)).toBe(
      utc("2026-11-01T05:30:00Z"),
    );
    // Paris, Sunday 2026-03-29: 02:30 does not exist; it runs at 03:30 CEST.
    expect(nextRunAfter(at("02:30"), "Europe/Paris", utc("2026-03-28T12:00:00Z"), 0)).toBe(
      utc("2026-03-29T01:30:00Z"),
    );
    // Paris, Sunday 2026-10-25: 02:30 happens twice; the first is 02:30 CEST.
    expect(nextRunAfter(at("02:30"), "Europe/Paris", utc("2026-10-24T12:00:00Z"), 0)).toBe(
      utc("2026-10-25T00:30:00Z"),
    );
  });
});
