// From Pixelings by Invisionnaire LLC (https://github.com/Invisionnaire-LLC/Pixelings), `host/deck/render.js`.
import { DOT_NAMES, type DotName, drawDot, type Eyes } from "./dots.ts";
import { one, Pixels, random, SCENES, type Scene, SIZE, sceneBase, sceneMotion } from "./scenes.ts";
import {
  ACCESSORIES,
  type AccessoryName,
  BODIES,
  HATS,
  type HatName,
  type Palette,
  type Rect,
  type Rgb,
  TEAL,
} from "./wardrobe.ts";

/** A sprite pixel, in key pixels. */
const U = 3;
const WHITE: Rgb = [235, 235, 235];
const OUTLINE: Rgb = [10, 10, 14];
const EYE: Rgb = [32, 32, 31];
const BODY = ["..XXXXXXX..", "..XXXXXXX..", "..XXXXXXX.."];
const LEGS = ["..X.X.X.X..", "..X...X...."];

// A 5×7 pixel font: column bitmaps, bit 0 the top row, in a 6-pixel cell. Capitals only.
const GLYPHS: Record<string, readonly number[]> = {
  A: [0x7c, 0x12, 0x11, 0x12, 0x7c],
  B: [0x7f, 0x49, 0x49, 0x49, 0x36],
  C: [0x3e, 0x41, 0x41, 0x41, 0x22],
  D: [0x7f, 0x41, 0x41, 0x22, 0x1c],
  E: [0x7f, 0x49, 0x49, 0x49, 0x41],
  F: [0x7f, 0x09, 0x09, 0x09, 0x01],
  G: [0x3e, 0x41, 0x49, 0x49, 0x7a],
  H: [0x7f, 0x08, 0x08, 0x08, 0x7f],
  I: [0x00, 0x41, 0x7f, 0x41, 0x00],
  J: [0x20, 0x40, 0x41, 0x3f, 0x01],
  K: [0x7f, 0x08, 0x14, 0x22, 0x41],
  L: [0x7f, 0x40, 0x40, 0x40, 0x40],
  M: [0x7f, 0x02, 0x0c, 0x02, 0x7f],
  N: [0x7f, 0x04, 0x08, 0x10, 0x7f],
  O: [0x3e, 0x41, 0x41, 0x41, 0x3e],
  P: [0x7f, 0x09, 0x09, 0x09, 0x06],
  Q: [0x3e, 0x41, 0x51, 0x21, 0x5e],
  R: [0x7f, 0x09, 0x19, 0x29, 0x46],
  S: [0x46, 0x49, 0x49, 0x49, 0x31],
  T: [0x01, 0x01, 0x7f, 0x01, 0x01],
  U: [0x3f, 0x40, 0x40, 0x40, 0x3f],
  V: [0x1f, 0x20, 0x40, 0x20, 0x1f],
  W: [0x3f, 0x40, 0x38, 0x40, 0x3f],
  X: [0x63, 0x14, 0x08, 0x14, 0x63],
  Y: [0x07, 0x08, 0x70, 0x08, 0x07],
  Z: [0x61, 0x51, 0x49, 0x45, 0x43],
};

/** How a Pixeling looks: who he is, what he wears, his habits and his place. */
export interface Look {
  /** The Codex dot he is, or null for Clawd. */
  dot: DotName | null;
  hat: HatName;
  hatColors: number;
  accessory: AccessoryName;
  accColor: number;
  body: number;
  tapMs: number;
  blinkMs: number;
  /** So no two blink or tap in step. */
  phase: number;
  scene: Scene;
  sceneSeed: number;
}

/** The look an agent has for life, dressed from its id alone, so a reload changes nobody. */
export function lookFor(id: string, codex: boolean): Look {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  const rand = random(seed);
  const below = (n: number) => Math.floor(rand() * n);
  const pick = <T>(list: readonly [T, ...T[]]): T => one(list, below(list.length));
  const hat = pick(Object.keys(HATS) as [HatName, ...HatName[]]);
  const accessory = pick(Object.keys(ACCESSORIES) as [AccessoryName, ...AccessoryName[]]);
  return {
    dot: codex ? pick(DOT_NAMES) : null,
    hat,
    hatColors: below(HATS[hat].colors.length),
    accessory,
    accColor: below(ACCESSORIES[accessory].length),
    body: below(BODIES.length),
    tapMs: pick([160, 200, 240, 300]),
    blinkMs: pick([2800, 3600, 4400, 5600]),
    phase: below(60_000),
    scene: pick(SCENES),
    sceneSeed: below(2 ** 31 - 1),
  };
}

function sprite(rect: Rect, rows: readonly string[], palette: Palette, x: number, y: number) {
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      const rgb = palette[ch];
      if (rgb) rect(x + c * U, y + r * U, U, U, rgb);
    });
  });
}

/** Centred on `cx`, the glyphs' top row at `top`. */
function text(rect: Rect, str: string, cx: number, top: number, rgb: Rgb) {
  let x = Math.round(cx - (str.length * 6 - 1) / 2);
  for (const ch of str) {
    GLYPHS[ch]?.forEach((bits, col) => {
      for (let row = 0; row < 7; row++) if (bits & (1 << row)) rect(x + col, top + row, 1, 1, rgb);
    });
    x += 6;
  }
}

// What he wears on his face and body, in key pixels from his body's top-left (x, y): his eyes are
// 3 pixels square at x+9 and x+21, y+6.
const WEAR: Record<AccessoryName, (rect: Rect, x: number, y: number, c: Rgb) => void> = {
  none() {},
  glasses(rect, x, y, c) {
    for (const ex of [x + 9, x + 21]) {
      rect(ex - 1, y + 5, 5, 1, c);
      rect(ex - 1, y + 9, 5, 1, c);
      rect(ex - 1, y + 5, 1, 5, c);
      rect(ex + 3, y + 5, 1, 5, c);
    }
    rect(x + 12, y + 6, 9, 1, c);
    rect(x + 6, y + 6, 2, 1, c);
    rect(x + 25, y + 6, 2, 1, c);
  },
  sunglasses(rect, x, y, c) {
    for (const ex of [x + 9, x + 21]) {
      rect(ex - 1, y + 5, 5, 4, c);
      rect(ex, y + 6, 1, 1, WHITE, 0.6);
    }
    rect(x + 12, y + 6, 9, 1, c);
  },
  bowtie(rect, x, y, c) {
    rect(x + 11, y + 10, 4, 5, c);
    rect(x + 18, y + 10, 4, 5, c);
    rect(x + 15, y + 11, 3, 3, [c[0] * 0.7, c[1] * 0.7, c[2] * 0.7]);
  },
  scarf(rect, x, y, c) {
    rect(x + 6, y + 9, 21, 3, c);
    rect(x + 20, y + 12, 3, 6, c);
  },
  blush(rect, x, y, c) {
    rect(x + 6, y + 8, 3, 1, c, 0.85);
    rect(x + 24, y + 8, 3, 1, c, 0.85);
  },
  moustache(rect, x, y, c) {
    rect(x + 11, y + 9, 11, 2, c);
    rect(x + 9, y + 10, 3, 2, c);
    rect(x + 21, y + 10, 3, 2, c);
  },
};

interface Pose {
  eyes: Eyes;
  /** How far each arm is raised, in key pixels (negative is up). */
  arms: readonly [number, number];
  atLaptop: boolean;
}

/** Him with his body's top-left at x, y and the hat above it; `solid` is the silhouette only. */
function character(
  rect: Rect,
  x: number,
  y: number,
  look: Look,
  now: number,
  pose: Pose,
  solid: Rgb | null,
) {
  const [left, right] = pose.arms;
  if (look.dot) {
    // A dot has no arms to tap with, so it hops a little.
    const hop = left < right ? 2 : 0;
    const { eyes, atLaptop } = pose;
    drawDot(rect, look.dot, x + 16.5, y + 24, { eyes, lookDx: 0, hop, atLaptop, solid });
    return;
  }
  const body = solid ?? one(BODIES, look.body);
  const hat: { rows: string[]; spin?: string[]; colors: [Palette, ...Palette[]] } = HATS[look.hat];
  const colors = one(hat.colors, look.hatColors);
  const worn = solid
    ? Object.fromEntries(Object.keys(colors).map((letter) => [letter, solid]))
    : colors;
  sprite(rect, BODY, { X: body }, x, y);
  sprite(rect, hat.spin && Math.floor(now / 120) % 2 ? hat.spin : hat.rows, worn, x, y - 4 * U);
  if (look.accessory !== "sunglasses" && !solid) {
    const [top, tall] = ({ open: [0, 3], down: [1, 2], closed: [2, 1] } as const)[pose.eyes];
    for (const col of [3, 7]) rect(x + col * U, y + 2 * U + top, U, tall, EYE);
  }
  sprite(rect, BODY, { X: body }, x, y + 3 * U);
  rect(x, y + 3 * U + left, 2 * U, U, body);
  rect(x + 9 * U, y + 3 * U + right, 2 * U, U, body);
  sprite(rect, LEGS, { X: body }, x, y + 6 * U);
  WEAR[look.accessory](rect, x, y, solid ?? one<Rgb>(ACCESSORIES[look.accessory], look.accColor));
}

/** With a one-pixel dark outline, so he stands out on any scene. */
function outlined(rect: Rect, x: number, y: number, look: Look, now: number, pose: Pose) {
  for (const [dx, dy] of [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ] as const)
    character(rect, x + dx, y + dy, look, now, pose, OUTLINE);
  character(rect, x, y, look, now, pose, null);
}

/** The bar over his hat: how full his context is, hotter as it fills. */
function contextBar(rect: Rect, pct: number) {
  const w = 44;
  const x = (SIZE - w) / 2;
  const heat: Rgb =
    pct > 90
      ? [255, 80, 80]
      : pct > 80
        ? [255, 130, 100]
        : pct > 70
          ? [255, 180, 100]
          : pct > 60
            ? [255, 220, 120]
            : TEAL;
  rect(x, 3, w, 4, [45, 45, 50]);
  rect(x, 3, Math.max(1, Math.round((w * Math.min(100, pct)) / 100)), 4, heat);
}

/** Letters the pixel font has: capitals, without accents. */
export const lettering = (word: string) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();

/** `word` on a dark strip; while `ticking`, its dots come one at a time and the word holds still. */
function strip(rect: Rect, word: string, t: number, ticking: boolean) {
  const w = word.length * 6 - 1;
  const x0 = Math.round((SIZE - (ticking ? w + 12 : w)) / 2);
  rect(0, 52, SIZE, 15, [0, 0, 0], 0.5);
  text(rect, word, x0 + w / 2 + 1, 57, OUTLINE);
  text(rect, word, x0 + w / 2, 56, WHITE);
  const dots = ticking ? Math.floor(t / 400) % 4 : 0;
  for (let i = 0; i < dots; i++) {
    const x = x0 + w + 2 + i * 4;
    rect(x + 1, 62, 2, 2, OUTLINE);
    rect(x, 61, 2, 2, WHITE);
  }
}

/** `typing` at his laptop, `waiting` with a slow bob, or `still`: at rest, with his eyes shut. */
export type Doing = "typing" | "waiting" | "still";

/** One frame of an agent's picture at `now`, RGB, 72 by 72. */
export function drawPixeling(
  look: Look,
  agent: { doing: Doing; word: string; contextPct: number | null },
  now: number,
): Uint8Array {
  const t = now + look.phase;
  const key = new Pixels();
  const { rect } = key;
  key.px.set(sceneBase(look.scene, look.sceneSeed));
  sceneMotion(look.scene, look.sceneSeed, t, rect);
  if (agent.contextPct !== null) contextBar(rect, agent.contextPct);
  const x = Math.round((SIZE - 11 * U) / 2);
  const y = 22;
  const blink = t % look.blinkMs < 160;
  if (agent.doing === "typing") {
    const arms = Math.floor(t / look.tapMs) % 2 ? ([-2, 0] as const) : ([0, -2] as const);
    outlined(rect, x, y, look, t, { eyes: blink ? "closed" : "down", arms, atLaptop: true });
    // His laptop, from behind.
    rect(x + 4, 33, 25, 13, [70, 70, 82]);
    rect(x + 15, 38, 3, 3, TEAL, 0.7);
    rect(x, 46, 33, 2, [110, 110, 120]);
  } else {
    const waiting = agent.doing === "waiting";
    const bob = waiting ? Math.floor(t / 1500) % 2 : 0;
    const eyes = waiting && !blink ? "open" : "closed";
    outlined(rect, x, y + bob, look, t, { eyes, arms: [0, 0], atLaptop: false });
  }
  strip(rect, lettering(agent.word), t, agent.doing !== "still");
  return key.px;
}
