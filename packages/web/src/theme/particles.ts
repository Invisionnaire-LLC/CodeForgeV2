import type { ThemeEmitter } from "@codeforge/contracts";

/**
 * Themes' particles (decision 379): each emitter keeps its count of particles alive in every
 * element its selector matches, drawn on one canvas over the app and clipped to the element, so
 * they follow it as it moves. Loaded only when the shown theme has emitters.
 */

type Range = readonly [number, number];

/** An emitter with every default filled in. */
export interface Emitter {
  target: string;
  count: number;
  from: "area" | "top" | "bottom" | "left" | "right";
  direction: number;
  spread: number;
  speed: Range;
  size: Range;
  life: Range;
  colors: readonly string[] | null;
  opacity: number;
  glow: number;
  twinkle: number;
  sway: number;
  image: string | null;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  age: number;
  color: string;
  phase: number;
}

const rangeOf = (value: number | readonly [number, number] | undefined, fallback: Range): Range =>
  value === undefined
    ? fallback
    : typeof value === "number"
      ? [value, value]
      : [Math.min(value[0], value[1]), Math.max(value[0], value[1])];

export function emitterOf(e: ThemeEmitter): Emitter {
  return {
    target: e.target,
    count: e.count,
    from: e.from ?? "area",
    direction: e.direction ?? 90,
    spread: e.spread ?? 20,
    speed: rangeOf(e.speed, [20, 50]),
    size: rangeOf(e.size, [1, 3]),
    life: rangeOf(e.life, [4, 8]),
    colors: e.colors ?? null,
    opacity: e.opacity ?? 0.8,
    glow: e.glow ?? 0,
    twinkle: e.twinkle ?? 0,
    sway: e.sway ?? 0,
    image: e.image ?? null,
  };
}

/** A new particle in a box `w` × `h`, born just outside the side the emitter names, or in it. */
export function spawn(
  e: Emitter,
  w: number,
  h: number,
  accent: string,
  random: () => number = Math.random,
): Particle {
  const pick = (r: Range) => r[0] + (r[1] - r[0]) * random();
  const size = pick(e.size);
  let x = random() * w;
  let y = random() * h;
  if (e.from === "top") y = -size;
  else if (e.from === "bottom") y = h + size;
  else if (e.from === "left") x = -size;
  else if (e.from === "right") x = w + size;
  const angle = ((e.direction + (random() - 0.5) * e.spread) * Math.PI) / 180;
  const speed = pick(e.speed);
  const colors = e.colors ?? [accent];
  return {
    x,
    y,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    size,
    life: pick(e.life),
    age: 0,
    color: colors[Math.floor(random() * colors.length)] ?? accent,
    phase: random() * Math.PI * 2,
  };
}

/** Moves a particle on by `dt` seconds; false once it has lived its life or left the box. */
export function step(p: Particle, dt: number, w: number, h: number): boolean {
  p.age += dt;
  p.x += p.vx * dt;
  p.y += p.vy * dt;
  const m = p.size * 2 + 4;
  return p.age < p.life && p.x > -m && p.x < w + m && p.y > -m && p.y < h + m;
}

/** How much of a particle shows: in over its first fifth, out over its last, flickering. */
export function alphaOf(e: Emitter, p: Particle): number {
  const t = p.life > 0 ? p.age / p.life : 1;
  const fade = Math.max(0, Math.min(1, t / 0.2, (1 - t) / 0.2));
  const flicker = 1 - e.twinkle * (0.5 + 0.5 * Math.sin(p.age * 6 + p.phase));
  return e.opacity * fade * flicker;
}

/** At most this many elements per emitter, so a broad selector cannot flood the screen. */
const TARGETS_MAX = 8;

/** Draws the emitters on `canvas`, which covers the window; returns how to stop. */
export function runParticles(
  canvas: HTMLCanvasElement,
  list: readonly ThemeEmitter[],
  images: Readonly<Record<string, string>>,
): () => void {
  const context = canvas.getContext("2d");
  if (!context) return () => {};
  const ctx = context;
  const emitters = list.map(emitterOf);
  const sprites = new Map<string, HTMLImageElement>();
  for (const e of emitters) {
    const url = e.image ? images[e.image] : undefined;
    if (e.image && url && !sprites.has(e.image)) {
      const sprite = new Image();
      sprite.src = url;
      sprites.set(e.image, sprite);
    }
  }
  const swarms = emitters.map(() => new Map<Element, Particle[]>());
  let targets: Element[][] = emitters.map(() => []);
  let accent = "#ffffff";
  let found = -Infinity;
  let last = performance.now();
  let frame = 0;

  const find = () => {
    targets = emitters.map((e) => {
      try {
        return [...document.querySelectorAll(e.target)].slice(0, TARGETS_MAX);
      } catch {
        return [];
      }
    });
    accent =
      getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || accent;
  };

  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    // The page changes under the particles: look for their elements again twice a second.
    if (now - found > 500) {
      found = now;
      find();
    }
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio);
      canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    emitters.forEach((e, i) => {
      const swarm = swarms[i];
      const here = targets[i] ?? [];
      if (!swarm) return;
      for (const element of swarm.keys()) if (!here.includes(element)) swarm.delete(element);
      const sprite = e.image ? sprites.get(e.image) : undefined;
      for (const element of here) {
        const box = element.getBoundingClientRect();
        if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > h) continue;
        let particles = swarm.get(element);
        if (!particles) {
          // A new element starts full, its particles at every age, not all born at once.
          particles = [];
          for (let k = 0; k < e.count; k++) {
            const p = spawn(e, box.width, box.height, accent);
            step(p, Math.random() * p.life, box.width, box.height);
            particles.push(p);
          }
          swarm.set(element, particles);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(box.left, box.top, box.width, box.height);
        ctx.clip();
        ctx.shadowBlur = e.glow * ratio;
        for (let k = 0; k < particles.length; k++) {
          let p = particles[k] as Particle;
          if (!step(p, dt, box.width, box.height)) {
            p = spawn(e, box.width, box.height, accent);
            particles[k] = p;
          }
          let x = box.left + p.x;
          let y = box.top + p.y;
          if (e.sway > 0) {
            // Across its path: the velocity turned a quarter.
            const speed = Math.hypot(p.vx, p.vy) || 1;
            const off = e.sway * Math.sin(p.age * 1.7 + p.phase);
            x += (-p.vy / speed) * off;
            y += (p.vx / speed) * off;
          }
          ctx.globalAlpha = alphaOf(e, p);
          if (sprite?.complete && sprite.naturalWidth > 0) {
            ctx.drawImage(sprite, x - p.size / 2, y - p.size / 2, p.size, p.size);
          } else {
            ctx.shadowColor = p.color;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(x, y, p.size / 2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }
    });
  };
  frame = requestAnimationFrame(draw);
  return () => cancelAnimationFrame(frame);
}
