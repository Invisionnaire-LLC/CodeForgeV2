import { describe, expect, it } from "vitest";
import { frameOrTimer } from "./frame.ts";

/** A screen and a clock the test fires by hand. */
function fakeHost() {
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  let next = 0;
  return {
    frames,
    timers,
    host: {
      requestFrame: (run: () => void) => {
        frames.set(++next, run);
        return next;
      },
      cancelFrame: (id: number) => void frames.delete(id),
      setTimer: (run: () => void) => {
        timers.set(++next, run);
        return next;
      },
      clearTimer: (id: number) => void timers.delete(id),
    },
  };
}

describe("stream updates are applied on the screen's frame (decision 234)", () => {
  it("runs once on the frame and drops the timer behind it", () => {
    const { host, frames, timers } = fakeHost();
    let runs = 0;
    frameOrTimer(host)(() => {
      runs += 1;
    });
    [...frames.values()][0]?.();
    expect(runs).toBe(1);
    expect(timers.size).toBe(0);
  });

  it("runs on the timer where no frame comes, as in a hidden tab", () => {
    const { host, frames, timers } = fakeHost();
    let runs = 0;
    frameOrTimer(host)(() => {
      runs += 1;
    });
    const frame = [...frames.values()][0];
    [...timers.values()][0]?.();
    expect(runs).toBe(1);
    expect(frames.size).toBe(0);
    frame?.();
    expect(runs).toBe(1);
  });

  it("runs nothing once cancelled", () => {
    const { host, frames, timers } = fakeHost();
    let runs = 0;
    const cancel = frameOrTimer(host)(() => {
      runs += 1;
    });
    cancel();
    expect(frames.size + timers.size).toBe(0);
    expect(runs).toBe(0);
  });
});
