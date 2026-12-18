import type { ThemeShader } from "@codeforge/contracts";
import { eventInputs, SHADER_NAMES, THEME_EVENTS } from "./events.ts";

/** The colors a shader gets from the theme, as `#rrggbb`. */
export interface ShaderColors {
  bg: string;
  card: string;
  text: string;
  accent: string;
}

const VERTEX = `#version 300 es
in vec2 cfPosition;
void main() { gl_Position = vec4(cfPosition, 0.0, 1.0); }`;

/**
 * The fragment shader around a theme's code (decision 373): Shadertoy's `mainImage`, with
 * `iTime`, `iTimeDelta`, `iFrame`, `iResolution`, `iMouse`, and the theme's colors as
 * `cfBg`, `cfCard`, `cfText` and `cfAccent` (linear 0–1 RGB), and what the app is doing
 * (decision 376): `cfEventAge[CF_SENT]` and the rest, seconds since each event, `cfEventAt[…]`
 * where it happened, `cfState` (`CF_RUNNING`…) and `cfStateAge`. A `#version` line in the code
 * is dropped; this one is the only one allowed.
 */
export function shaderSource(code: string): string {
  const body = code.replace(/^\s*#version[^\n]*\n?/m, "");
  return `#version 300 es
precision highp float;
precision highp int;
uniform vec3 iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform int iFrame;
uniform vec4 iMouse;
uniform vec3 cfBg;
uniform vec3 cfCard;
uniform vec3 cfText;
uniform vec3 cfAccent;
uniform float cfEventAge[${THEME_EVENTS.length}];
uniform vec2 cfEventAt[${THEME_EVENTS.length}];
uniform int cfState;
uniform float cfStateAge;
${SHADER_NAMES}
out vec4 cfColor;
#line 1
${body}
void main() {
  vec4 color = vec4(0.0, 0.0, 0.0, 1.0);
  mainImage(color, gl_FragCoord.xy);
  cfColor = color;
}`;
}

/** `#rrggbb` as 0–1 RGB; black for anything else. */
export function rgb(hex: string): [number, number, number] {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!match) return [0, 0, 0];
  return [1, 2, 3].map((i) => Number.parseInt(match[i] ?? "0", 16) / 255) as [
    number,
    number,
    number,
  ];
}

/** At most this many frames a second: a backdrop does not need more. */
const FPS = 30;

export interface ShaderRun {
  /** New colors, read on the next frame. */
  colors(colors: ShaderColors): void;
  stop(): void;
}

/**
 * Draws a theme's shader into a canvas until stopped (decision 373). It renders at the shader's
 * `scale` of the canvas's pixels, at most 30 times a second, nothing while the page is hidden,
 * and one still frame when `moving` is false (reduced motion, effects off, or speed 0). A shader
 * that does not compile, or a lost GPU context, ends the run and calls `failed` with the reason.
 */
export function runShader(
  canvas: HTMLCanvasElement,
  shader: ThemeShader,
  options: { colors: ShaderColors; moving: boolean; failed(reason: string): void },
): ShaderRun {
  let stopped = false;
  let frame = 0;
  let raf = 0;
  let colors = options.colors;
  let observer: ResizeObserver | null = null;
  let release = () => {};
  const fail = (reason: string) => {
    if (stopped) return;
    stop();
    options.failed(reason);
  };
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
    premultipliedAlpha: false,
  });
  function stop() {
    stopped = true;
    cancelAnimationFrame(raf);
    observer?.disconnect();
    document.removeEventListener("visibilitychange", wake);
    window.removeEventListener("pointermove", point);
    release();
  }
  if (!gl) {
    queueMicrotask(() => fail("WebGL 2 is not available here."));
    return { colors() {}, stop };
  }
  const compile = (type: number, source: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) ?? "";
      gl.deleteShader(s);
      throw new Error(log.trim() || "The shader did not compile.");
    }
    return s;
  };
  let program: WebGLProgram | null = null;
  try {
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl.FRAGMENT_SHADER, shaderSource(shader.code));
    program = gl.createProgram();
    if (!program || !vertex || !fragment) throw new Error("The shader did not compile.");
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program)?.trim() || "The shader did not link.");
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    queueMicrotask(() => fail(reason));
    return { colors() {}, stop };
  }
  // biome-ignore lint/correctness/useHookAtTopLevel: WebGL's useProgram, not a React hook.
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  const made = program;
  // The canvas is used again for the next shader: this one's program and buffer go with it.
  release = () => {
    gl.deleteProgram(made);
    gl.deleteBuffer(buffer);
  };
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "cfPosition");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const at = (name: string) => gl.getUniformLocation(program, name);
  const u = {
    resolution: at("iResolution"),
    time: at("iTime"),
    delta: at("iTimeDelta"),
    frame: at("iFrame"),
    mouse: at("iMouse"),
    bg: at("cfBg"),
    card: at("cfCard"),
    text: at("cfText"),
    accent: at("cfAccent"),
    eventAge: at("cfEventAge"),
    eventAt: at("cfEventAt"),
    state: at("cfState"),
    stateAge: at("cfStateAge"),
  };
  canvas.addEventListener("webglcontextlost", () => fail("The GPU stopped drawing the shader."), {
    once: true,
  });

  const scale = shader.scale ?? 0.5;
  const speed = shader.speed ?? 1;
  const moving = options.moving && speed > 0;
  const mouse = [0, 0, 0, 0];
  function point(e: PointerEvent) {
    const box = canvas.getBoundingClientRect();
    mouse[0] = (e.clientX - box.left) * (canvas.width / Math.max(1, box.width));
    mouse[1] = (box.bottom - e.clientY) * (canvas.height / Math.max(1, box.height));
  }
  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2) * scale;
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
  };
  let clock = 0;
  let last = performance.now();
  let drawn = 0;
  const draw = (now: number) => {
    if (stopped) return;
    resize();
    const delta = moving ? ((now - last) / 1000) * speed : 0;
    last = now;
    clock += delta;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform3f(u.resolution, canvas.width, canvas.height, 1);
    gl.uniform1f(u.time, clock);
    gl.uniform1f(u.delta, delta);
    gl.uniform1i(u.frame, frame++);
    gl.uniform4f(u.mouse, mouse[0] ?? 0, mouse[1] ?? 0, 0, 0);
    gl.uniform3f(u.bg, ...rgb(colors.bg));
    gl.uniform3f(u.card, ...rgb(colors.card));
    gl.uniform3f(u.text, ...rgb(colors.text));
    gl.uniform3f(u.accent, ...rgb(colors.accent));
    const events = eventInputs(now, {
      box: canvas.getBoundingClientRect(),
      width: canvas.width,
      height: canvas.height,
    });
    gl.uniform1fv(u.eventAge, events.ages);
    gl.uniform2fv(u.eventAt, events.places);
    gl.uniform1i(u.state, events.state);
    gl.uniform1f(u.stateAge, events.stateAge);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  const loop = (now: number) => {
    if (stopped) return;
    if (!document.hidden && now - drawn >= 1000 / FPS - 2) {
      drawn = now;
      draw(now);
    }
    raf = requestAnimationFrame(loop);
  };
  function wake() {
    last = performance.now();
  }
  // A still shader draws again only when its size or colors change.
  observer =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver(() => {
          if (!moving) draw(performance.now());
        });
  observer?.observe(canvas);
  document.addEventListener("visibilitychange", wake);
  if (moving) {
    window.addEventListener("pointermove", point, { passive: true });
    raf = requestAnimationFrame(loop);
  } else {
    draw(performance.now());
  }
  return {
    colors(next) {
      colors = next;
      if (!moving) draw(performance.now());
    },
    stop,
  };
}
