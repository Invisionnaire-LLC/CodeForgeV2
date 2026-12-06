import { createFakeClock, type FakeClock } from "./time.ts";

export type Cancel = () => void;

/** Timers behind an interface so tests advance time instead of sleeping. */
export interface Scheduler {
  setTimeout(fn: () => void, ms: number): Cancel;
}

// Timers are global in browsers and Node; declared here because shared has no DOM or Node types.
declare function setTimeout(fn: () => void, ms: number): unknown;
declare function clearTimeout(handle: unknown): void;

export const systemScheduler: Scheduler = {
  setTimeout(fn, ms) {
    const handle = setTimeout(fn, ms);
    return () => clearTimeout(handle);
  },
};

export interface ManualScheduler extends Scheduler {
  readonly clock: FakeClock;
  /** Runs every timer due within `ms`, in time order, including timers they schedule. */
  advance(ms: number): void;
  /** Runs timers until none are left (bounded, to catch runaway loops). */
  runAll(maxTimers?: number): void;
  readonly pending: number;
  /** When the next timer is due, or null if none is scheduled. */
  nextAt(): number | null;
}

interface Timer {
  at: number;
  order: number;
  fn: () => void;
}

export function createManualScheduler(clock: FakeClock = createFakeClock()): ManualScheduler {
  let timers: Timer[] = [];
  let order = 0;

  function next(): Timer | undefined {
    let best: Timer | undefined;
    for (const t of timers) {
      if (!best || t.at < best.at || (t.at === best.at && t.order < best.order)) best = t;
    }
    return best;
  }

  function runOne(timer: Timer) {
    timers = timers.filter((t) => t !== timer);
    if (timer.at > clock.now()) clock.set(timer.at);
    timer.fn();
  }

  return {
    clock,
    setTimeout(fn, ms) {
      const timer = { at: clock.now() + Math.max(0, ms), order: order++, fn };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
    advance(ms) {
      const until = clock.now() + ms;
      for (let t = next(); t && t.at <= until; t = next()) runOne(t);
      clock.set(until);
    },
    runAll(maxTimers = 100_000) {
      for (let i = 0, t = next(); t; t = next(), i += 1) {
        if (i >= maxTimers) throw new Error(`runAll: more than ${maxTimers} timers`);
        runOne(t);
      }
    },
    get pending() {
      return timers.length;
    },
    nextAt() {
      return next()?.at ?? null;
    },
  };
}
