import type { ThreadStatus } from "@codeforge/contracts";

/**
 * Moments a theme can animate (decision 376). Each is marked for CSS on the root and on the
 * element it happened at, as a word in `data-cf-event`, and handed to the shader as the seconds
 * since it last happened and where. The order is the shader's: `CF_SENT` is 0, and so on.
 */
export const THEME_EVENTS = [
  "sent",
  "replied",
  "failed",
  "asked",
  "opened",
  "fold",
  "unfold",
] as const;
export type ThemeEvent = (typeof THEME_EVENTS)[number];

/** The open thread's state for themes, in the shader's order: `cfState` 0 is idle. */
const THEME_STATES = ["idle", "running", "needs-input", "error"] as const;

/** A theme's animation for an event is held at most this long before its mark comes off. */
const LONGEST_MS = 10_000;
/** What the shader reads for an event that has not happened. */
export const NEVER = 1e6;

interface Moment {
  /** performance.now() when it last happened. */
  at: number;
  /** Its middle in the window, in CSS pixels from the top left. */
  x: number;
  y: number;
}

const moments = new Map<ThemeEvent, Moment>();
let state: { value: ThreadStatus | null; since: number } = { value: null, since: 0 };
/** Each element's newest mark of each event, so an older one ending leaves a newer one alone. */
const marks = new WeakMap<Element, Map<ThemeEvent, number>>();
let counter = 0;

function words(element: Element): string[] {
  return (element.getAttribute("data-cf-event") ?? "").split(" ").filter(Boolean);
}

function unmark(element: Element, name: ThemeEvent) {
  const rest = words(element).filter((word) => word !== name);
  if (rest.length > 0) element.setAttribute("data-cf-event", rest.join(" "));
  else element.removeAttribute("data-cf-event");
}

/** Puts the word on, again from the start if it is already there, so its animation plays anew. */
function mark(element: Element, name: ThemeEvent): number {
  if (words(element).includes(name)) {
    unmark(element, name);
    // Reading the layout makes the browser see the word gone before it comes back.
    void (element as HTMLElement).offsetWidth;
  }
  element.setAttribute("data-cf-event", [...words(element), name].join(" "));
  const id = ++counter;
  const held = marks.get(element) ?? new Map<ThemeEvent, number>();
  held.set(name, id);
  marks.set(element, held);
  return id;
}

/** Ends once the animations the mark started have run, or at the latest after ten seconds. */
function settled(): Promise<void> {
  return new Promise((resolve) => {
    const limit = setTimeout(resolve, LONGEST_MS);
    const done = () => {
      clearTimeout(limit);
      resolve();
    };
    // Two frames: the styles the word brings are worked out, and their animations started.
    const next =
      typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (f: () => void) => setTimeout(f, 16);
    next(() =>
      next(() => {
        const running =
          typeof document.getAnimations === "function"
            ? document
                .getAnimations()
                .filter((a) => Number.isFinite(a.effect?.getComputedTiming().endTime ?? 0))
            : [];
        Promise.allSettled(running.map((a) => a.finished)).then(done);
      }),
    );
  });
}

/** Remembers when and where an event happened, for the shader. */
export function noteMoment(name: ThemeEvent, at: number, x: number, y: number) {
  moments.set(name, { at, x, y });
}

/**
 * Something a theme may animate just happened. `at` is where: it gets the mark too, and its
 * middle is the place the shader is told. With no element the middle of the window is used.
 */
export function themeEvent(name: ThemeEvent, at?: Element | null) {
  if (typeof document === "undefined") return;
  const box = at?.getBoundingClientRect();
  noteMoment(
    name,
    performance.now(),
    box ? box.left + box.width / 2 : window.innerWidth / 2,
    box ? box.top + box.height / 2 : window.innerHeight / 2,
  );
  const targets = [document.documentElement, ...(at ? [at] : [])];
  const ids = targets.map((element) => mark(element, name));
  void settled().then(() => {
    targets.forEach((element, i) => {
      if (marks.get(element)?.get(name) === ids[i]) unmark(element, name);
    });
  });
}

/** The open thread's state, on the root as `data-cf-state` and for the shader; null: none open. */
export function themeState(value: ThreadStatus | null) {
  if (typeof document === "undefined" || value === state.value) return;
  state = { value, since: performance.now() };
  if (value) document.documentElement.setAttribute("data-cf-state", value);
  else document.documentElement.removeAttribute("data-cf-state");
}

/** What the shader reads each frame: ages in seconds, places in the canvas's pixels. */
export function eventInputs(
  now: number,
  canvas: { box: DOMRect; width: number; height: number },
): { ages: Float32Array; places: Float32Array; state: number; stateAge: number } {
  const ages = new Float32Array(THEME_EVENTS.length).fill(NEVER);
  const places = new Float32Array(THEME_EVENTS.length * 2);
  const sx = canvas.width / Math.max(1, canvas.box.width);
  const sy = canvas.height / Math.max(1, canvas.box.height);
  THEME_EVENTS.forEach((name, i) => {
    const moment = moments.get(name);
    if (!moment) return;
    ages[i] = Math.max(0, (now - moment.at) / 1000);
    places[i * 2] = (moment.x - canvas.box.left) * sx;
    // gl_FragCoord counts up from the bottom.
    places[i * 2 + 1] = (canvas.box.bottom - moment.y) * sy;
  });
  const index = state.value ? THEME_STATES.indexOf(state.value) : 0;
  return {
    ages,
    places,
    state: Math.max(0, index),
    stateAge: state.value ? (now - state.since) / 1000 : NEVER,
  };
}

/** The `#define`s that name events and states in a theme's shader. */
export const SHADER_NAMES = [
  ...THEME_EVENTS.map((name, i) => `#define CF_${name.toUpperCase()} ${i}`),
  ...THEME_STATES.map((name, i) => `#define CF_${name.toUpperCase().replace("-", "_")} ${i}`),
].join("\n");

/** Forgets every event and the state; for tests. */
export function resetThemeEvents() {
  moments.clear();
  state = { value: null, since: 0 };
}
