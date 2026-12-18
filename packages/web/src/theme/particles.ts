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
  zIndex: number | null;
  region: readonly [number, number, number, number] | null;
  blend: "normal" | "add";
  feather: number;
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
    zIndex: e.zIndex ?? null,
    region: e.region ?? null,
    blend: e.blend ?? "normal",
    feather: e.feather ?? 0,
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

/** Where one element's particles are drawn and where in it they live, in the canvas's pixels. */
interface Place {
  ctx: CanvasRenderingContext2D;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A canvas of its own inside an element, for an emitter drawn under the theme's layers. */
function innerCanvas(element: Element, zIndex: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.dataset.cf = "particles";
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = `position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:${zIndex}`;
  element.append(canvas);
  return canvas;
}

/** Fades what is drawn in `place` out toward its edges, `by` pixels in from each. */
function feather(c: CanvasRenderingContext2D, place: Place, by: number) {
  const { x, y, w, h } = place;
  const d = Math.min(by, w / 2, h / 2);
  c.globalCompositeOperation = "destination-out";
  c.globalAlpha = 1;
  c.shadowBlur = 0;
  const edges: [number, number, number, number][] = [
    [x, y, x, y + d],
    [x, y + h, x, y + h - d],
    [x, y, x + d, y],
    [x + w, y, x + w - d, y],
  ];
  for (const [x0, y0, x1, y1] of edges) {
    const fade = c.createLinearGradient(x0, y0, x1, y1);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = fade;
    c.fillRect(x, y, w, h);
  }
}

/** Draws the emitters on `canvas`, which covers the window, or inside their elements. */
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
  const inner = new Map<Element, HTMLCanvasElement>();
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
    // An element gone, or no longer drawn inside, takes its canvas with it.
    for (const [element, own] of inner) {
      const wanted = emitters.some((e, i) => e.zIndex !== null && targets[i]?.includes(element));
      if (!wanted || !element.isConnected) {
        own.remove();
        inner.delete(element);
      }
    }
  };

  const size = (target: HTMLCanvasElement, w: number, h: number, ratio: number) => {
    if (target.width !== Math.round(w * ratio) || target.height !== Math.round(h * ratio)) {
      target.width = Math.round(w * ratio);
      target.height = Math.round(h * ratio);
    }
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
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    size(canvas, vw, vh, ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, vw, vh);
    const cleared = new Set<HTMLCanvasElement>();
    emitters.forEach((e, i) => {
      const swarm = swarms[i];
      const here = targets[i] ?? [];
      if (!swarm) return;
      for (const element of swarm.keys()) if (!here.includes(element)) swarm.delete(element);
      const sprite = e.image ? sprites.get(e.image) : undefined;
      for (const element of here) {
        const box = element.getBoundingClientRect();
        if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > vh) continue;
        let place: Place;
        if (e.zIndex === null) {
          place = { ctx, x: box.left, y: box.top, w: box.width, h: box.height };
        } else {
          let own = inner.get(element);
          if (!own) {
            own = innerCanvas(element, e.zIndex);
            inner.set(element, own);
          }
          const ownCtx = own.getContext("2d");
          if (!ownCtx) continue;
          const w = element.clientWidth;
          const h = element.clientHeight;
          size(own, w, h, ratio);
          ownCtx.setTransform(ratio, 0, 0, ratio, 0, 0);
          if (!cleared.has(own)) {
            ownCtx.clearRect(0, 0, w, h);
            cleared.add(own);
          }
          place = { ctx: ownCtx, x: 0, y: 0, w, h };
        }
        if (e.region) {
          const [left, top, width, height] = e.region;
          place = {
            ...place,
            x: place.x + Math.min(left, place.w),
            y: place.y + Math.min(top, place.h),
            w: Math.max(0, Math.min(width, place.w - left)),
            h: Math.max(0, Math.min(height, place.h - top)),
          };
        }
        if (place.w < 4 || place.h < 4) continue;
        drawSwarm(e, swarm, element, place, sprite, dt, ratio);
      }
    });
  };

  const drawSwarm = (
    e: Emitter,
    swarm: Map<Element, Particle[]>,
    element: Element,
    place: Place,
    sprite: HTMLImageElement | undefined,
    dt: number,
    ratio: number,
  ) => {
    const { w, h } = place;
    // A feathered emitter draws on a scratch layer first, so its fade leaves the others alone.
    const layered = e.feather > 0 ? scratchFor(w, h, ratio) : null;
    const c = layered ?? place.ctx;
    const ox = layered ? 0 : place.x;
    const oy = layered ? 0 : place.y;
    let particles = swarm.get(element);
    if (!particles) {
      // A new element starts full, its particles at every age, not all born at once.
      particles = [];
      for (let k = 0; k < e.count; k++) {
        const p = spawn(e, w, h, accent);
        step(p, Math.random() * p.life, w, h);
        particles.push(p);
      }
      swarm.set(element, particles);
    }
    const blend = e.blend === "add" ? "lighter" : "source-over";
    c.save();
    c.beginPath();
    c.rect(ox, oy, w, h);
    c.clip();
    c.globalCompositeOperation = layered ? "source-over" : blend;
    c.shadowBlur = e.glow * ratio;
    const drawn = sprite?.complete && sprite.naturalWidth > 0 ? sprite : null;
    for (let k = 0; k < particles.length; k++) {
      let p = particles[k] as Particle;
      if (!step(p, dt, w, h)) {
        p = spawn(e, w, h, accent);
        particles[k] = p;
      }
      let x = ox + p.x;
      let y = oy + p.y;
      if (e.sway > 0) {
        // Across its path: the velocity turned a quarter.
        const speed = Math.hypot(p.vx, p.vy) || 1;
        const off = e.sway * Math.sin(p.age * 1.7 + p.phase);
        x += (-p.vy / speed) * off;
        y += (p.vx / speed) * off;
      }
      c.globalAlpha = alphaOf(e, p);
      if (drawn) {
        // An image keeps its own shape; its width is the particle's size.
        const tall = (p.size * drawn.naturalHeight) / drawn.naturalWidth;
        c.drawImage(drawn, x - p.size / 2, y - tall / 2, p.size, tall);
      } else {
        c.shadowColor = p.color;
        c.fillStyle = p.color;
        c.beginPath();
        c.arc(x, y, p.size / 2, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.restore();
    if (layered) {
      feather(layered, { ctx: layered, x: 0, y: 0, w, h }, e.feather);
      const out = place.ctx;
      out.save();
      out.globalCompositeOperation = blend;
      out.drawImage(
        layered.canvas,
        0,
        0,
        Math.round(w * ratio),
        Math.round(h * ratio),
        place.x,
        place.y,
        w,
        h,
      );
      out.restore();
    }
  };

  // One scratch layer, cleared and sized for each feathered emitter in turn.
  let scratch: CanvasRenderingContext2D | null = null;
  const scratchFor = (w: number, h: number, ratio: number) => {
    if (!scratch) scratch = document.createElement("canvas").getContext("2d");
    if (!scratch) return null;
    size(scratch.canvas, w, h, ratio);
    scratch.setTransform(ratio, 0, 0, ratio, 0, 0);
    scratch.globalCompositeOperation = "source-over";
    scratch.clearRect(0, 0, w, h);
    return scratch;
  };

  frame = requestAnimationFrame(draw);
  return () => {
    cancelAnimationFrame(frame);
    for (const own of inner.values()) own.remove();
    inner.clear();
  };
}
