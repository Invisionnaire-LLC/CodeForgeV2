import type { ScheduleRecurrence } from "@codeforge/contracts";
import type { IdGenerator } from "@codeforge/shared";
import type { Engine } from "./engine.ts";
import type { JobHandler } from "./jobs.ts";

/**
 * When scheduled tasks run (M8). Pure: wall-clock times are read in the schedule's own time zone
 * through Intl, so a daily 09:00 stays 09:00 across daylight-saving changes.
 */

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** The zone's wall clock minus UTC at the instant `ms`. */
function zoneOffset(ms: number, timeZone: string): number {
  const parts = formatter(timeZone).formatToParts(new Date(ms));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour") % 24,
    get("minute"),
    get("second"),
  );
  return wall - Math.floor(ms / 1000) * 1000;
}

/**
 * The instant a wall-clock time happens in the zone. A time skipped by a daylight-saving jump
 * lands just after the jump; a time that happens twice takes the first.
 */
function zonedToUtc(
  y: number,
  month: number,
  d: number,
  h: number,
  min: number,
  timeZone: string,
): number {
  const wall = Date.UTC(y, month, d, h, min);
  // The offsets on either side of any change that day (zones change at most once a day).
  const candidates = [
    wall - zoneOffset(wall - DAY, timeZone),
    wall - zoneOffset(wall + DAY, timeZone),
  ];
  const real = candidates.filter((at) => at + zoneOffset(at, timeZone) === wall);
  return real.length > 0 ? Math.min(...real) : Math.max(...candidates);
}

/**
 * The first run strictly after `after`, or null when there is none (a one-time schedule whose
 * time has passed). Interval schedules keep their rhythm from `anchor`, the last planned run.
 */
export function nextRunAfter(
  recurrence: ScheduleRecurrence,
  timeZone: string,
  after: number,
  anchor: number,
): number | null {
  switch (recurrence.kind) {
    case "once":
      return recurrence.at > after ? recurrence.at : null;
    case "interval": {
      const step = recurrence.everyMinutes * MINUTE;
      const steps = Math.max(1, Math.floor((after - anchor) / step) + 1);
      return anchor + steps * step;
    }
    case "daily": {
      const [h = 0, min = 0] = recurrence.time.split(":").map(Number);
      const today = new Date(after + zoneOffset(after, timeZone));
      // Eight days: today's time may have passed and only one weekday may be chosen.
      for (let i = 0; i <= 7; i += 1) {
        const day = new Date(
          Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i),
        );
        if (!recurrence.days.includes(day.getUTCDay())) continue;
        const at = zonedToUtc(
          day.getUTCFullYear(),
          day.getUTCMonth(),
          day.getUTCDate(),
          h,
          min,
          timeZone,
        );
        if (at > after) return at;
      }
      return null;
    }
  }
}

/** A schedule's time came: the decider checks it still applies, as for a usage-limit retry. */
export function createScheduleDueHandler(deps: {
  engine: Engine;
  ids: IdGenerator;
}): JobHandler<"schedule-due"> {
  return async (payload) => {
    deps.engine.submit(deps.ids.next("command"), { type: "schedule.due", payload });
  };
}
