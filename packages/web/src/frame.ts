/** The screen and clock `frameOrTimer` runs on; the browser's own by default. */
export interface FrameHost {
  requestFrame(run: () => void): number;
  cancelFrame(id: number): void;
  setTimer(run: () => void, ms: number): number;
  clearTimer(id: number): void;
}

const browser: FrameHost = {
  requestFrame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (run, ms) => window.setTimeout(run, ms),
  clearTimer: (id) => window.clearTimeout(id),
};

/** A hidden tab gets no frames; its threads must still keep up, for notifications and titles. */
const HIDDEN_MS = 250;

/**
 * Runs a callback once, on the screen's next frame, so stream updates are drawn in step with
 * the display. A timer stands behind the frame for when none comes. Returns a cancel.
 */
export function frameOrTimer(host: FrameHost = browser) {
  return (run: () => void) => {
    let frame = 0;
    let timer = 0;
    const cancel = () => {
      host.cancelFrame(frame);
      host.clearTimer(timer);
    };
    let ran = false;
    const once = () => {
      if (ran) return;
      ran = true;
      cancel();
      run();
    };
    frame = host.requestFrame(once);
    timer = host.setTimer(once, HIDDEN_MS);
    return cancel;
  };
}
