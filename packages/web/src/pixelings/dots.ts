// From Pixelings by Invisionnaire LLC (https://github.com/Invisionnaire-LLC/Pixelings), `host/deck/dots.js`.
import type { Rect, Rgb } from "./wardrobe.ts";

// The Codex dots: Codex's own characters, soft body-less shapes with a signature look each.
const C = 3;

export type Eyes = "open" | "down" | "closed";
type Draw = (x: number, y: number, w: number, h: number, rgb: Rgb) => void;
type Round = (cx: number, cy: number, radius: number) => void;
type Disc = (cx: number, cy: number, radius: number, rgb: Rgb) => void;

interface Dot {
  color: Rgb;
  rows: string[];
  /** Where its eyes sit, for peeking over a laptop. */
  eyeY: number;
  top?(r: Draw): void;
  face(r: Draw, eyes: Eyes, dx: number, dy: number, ring: Round, disc: Disc, color: Rgb): void;
}

const INK: Rgb = [20, 20, 24];
const WHITE: Rgb = [245, 245, 245];

// Each dot: its shape (X its colour), its colour, where its eyes sit (for
// peeking over a laptop) and what makes it itself, drawn by `face`.
const DOTS: Record<DotName, Dot> = {
  cloud: {
    color: [72, 150, 235],
    rows: [
      "....XXX......",
      "..XXXXXX.XX..",
      ".XXXXXXXXXXX.",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      ".XXXXXXXXXXXX",
      ".XXXXXXXXXXX.",
      "..XXX..XXXX..",
    ],
    eyeY: 14,
    // A black beret, worn to one side, and two dot eyes.
    top(r) {
      const beret: Rgb = [48, 48, 58];
      r(3, -1, 21, 3, beret);
      r(1, 1, 24, 2, beret);
      r(12, -4, 3, 3, beret);
      r(6, -1, 9, 1, [80, 80, 92]);
    },
    face(r, eyes, dx, dy) {
      for (const ex of [14, 24]) {
        if (eyes === "closed") r(ex + dx - 1, 16 + dy, 4, 1, INK);
        else r(ex + dx, 13 + dy, 3, 4, INK);
      }
    },
  },
  triangle: {
    color: [245, 200, 40],
    rows: [
      "......X......",
      ".....XXX.....",
      ".....XXX.....",
      "....XXXXX....",
      "...XXXXXXX...",
      "...XXXXXXX...",
      "..XXXXXXXXX..",
      ".XXXXXXXXXXX.",
      "XXXXXXXXXXXXX",
      ".XXXXXXXXXXX.",
    ],
    eyeY: 17,
    // Round glasses over closed, smiling eyes, and a bow tie.
    face(r, _eyes, dx, dy, ring) {
      for (const cx of [14, 25]) {
        ring(cx + dx, 17 + dy, 4);
        r(cx + dx - 2, 18 + dy, 1, 1, INK);
        r(cx + dx - 1, 19 + dy, 3, 1, INK);
        r(cx + dx + 2, 18 + dy, 1, 1, INK);
      }
      r(18 + dx, 16 + dy, 4, 1, INK);
      bowTie(r, 19.5, 25);
    },
  },
  frog: {
    color: [175, 230, 60],
    rows: [
      ".XXX.....XXX.",
      "XXXXX...XXXXX",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      ".XXXXXXXXXXX.",
      ".XXXXXXXXXXX.",
      "..XXXXXXXXX..",
    ],
    eyeY: 5,
    // Big googly eyes up top, and a bow tie.
    face(r, eyes, dx, dy, _ring, disc, color) {
      for (const cx of [7, 32]) {
        disc(cx, 5, 4, WHITE);
        if (eyes === "closed") disc(cx, 5, 4, color);
        else r(cx - 1 + Math.sign(dx) * 2, 4 + dy, 3, 3, INK);
      }
      bowTie(r, 19.5, 20);
    },
  },
  heart: {
    color: [220, 60, 200],
    rows: [
      ".XXX.....XXX.",
      "XXXXX...XXXXX",
      "XXXXXX.XXXXXX",
      "XXXXXXXXXXXXX",
      "XXXXXXXXXXXXX",
      ".XXXXXXXXXXX.",
      "..XXXXXXXXX..",
      "...XXXXXXX...",
      "....XXXXX....",
      ".....XXX.....",
    ],
    eyeY: 12,
    // Round sunglasses.
    face(r, _eyes, dx, dy, _ring, disc) {
      for (const cx of [13, 26]) {
        disc(cx + dx, 12 + dy, 4, INK);
        r(cx + dx - 2, 10 + dy, 1, 1, [120, 120, 130]);
      }
      r(16 + dx, 11 + dy, 7, 1, INK);
    },
  },
  stack: {
    color: [150, 110, 225],
    rows: [
      "..XXXXX..",
      ".XXXXXXX.",
      ".XXXXXXX.",
      "..XXXXX..",
      ".XXXXXXX.",
      "XXXXXXXXX",
      "XXXXXXXXX",
      "XXXXXXXXX",
      ".XXXXXXX.",
      "..XXXXX..",
    ],
    eyeY: 19,
    // Two balls, a little yellow flower on top, dot eyes on the lower one.
    top(r) {
      const y: Rgb = [250, 210, 60];
      r(10, -6, 3, 3, y);
      r(14, -6, 3, 3, y);
      r(12, -8, 3, 3, y);
      r(12, -4, 3, 3, y);
      r(13, -5, 1, 1, [230, 140, 30]);
    },
    face(r, eyes, dx, dy) {
      for (const ex of [9, 16]) {
        if (eyes === "closed") r(ex + dx - 1, 21 + dy, 4, 1, INK);
        else r(ex + dx, 18 + dy, 2, 4, INK);
      }
    },
  },
};

function bowTie(r: Draw, cx: number, y: number) {
  r(cx - 6, y, 4, 4, INK);
  r(cx + 2, y, 4, 4, INK);
  r(cx - 2, y + 1, 4, 2, INK);
}

export const DOT_NAMES = ["cloud", "triangle", "frog", "heart", "stack"] as const;
export type DotName = (typeof DOT_NAMES)[number];

/**
 * Draws dot `name` with its bottom centred on (cx, bottom) in key pixels. `atLaptop` raises it so
 * its eyes clear the lid; `solid` draws the silhouette only, for the outline.
 */
export function drawDot(
  rect: Rect,
  name: DotName,
  cx: number,
  bottom: number,
  pose: { eyes: Eyes; lookDx: number; hop: number; atLaptop: boolean; solid: Rgb | null },
) {
  const { eyes, solid } = pose;
  const d = DOTS[name];
  const w = (d.rows[0]?.length ?? 0) * C;
  const h = d.rows.length * C;
  const x = Math.round(cx - w / 2);
  let y = bottom - h - pose.hop;
  if (pose.atLaptop) y = Math.max(10, Math.min(y, 27 - d.eyeY));
  const color = solid ?? d.color;
  const r: Draw = (rx, ry, rw, rh, rgb) => rect(x + rx, y + ry, rw, rh, solid ?? rgb);
  d.top?.(r);
  d.rows.forEach((row, ry) => {
    [...row].forEach((ch, rx) => {
      if (ch === "X") rect(x + rx * C, y + ry * C, C, C, color);
    });
  });
  if (solid) return;
  const disc: Disc = (dcx, dcy, rad, rgb) => {
    for (let yy = -rad; yy <= rad; yy++) {
      const half = Math.floor(Math.sqrt(rad * rad - yy * yy) + 0.3);
      r(dcx - half, dcy + yy, half * 2 + 1, 1, rgb);
    }
  };
  const ring: Round = (rcx, rcy, rad) => {
    disc(rcx, rcy, rad, INK);
    disc(rcx, rcy, rad - 1, d.color);
  };
  d.face(r, eyes, Math.round(pose.lookDx / 2), eyes === "down" ? 1 : 0, ring, disc, d.color);
}
