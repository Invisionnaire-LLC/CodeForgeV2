import { useEffect, useRef, useState } from "react";
import { useThemeEffects } from "../theme/apply.ts";
import { runShader, type ShaderColors, type ShaderRun } from "../theme/shader.ts";

function readColors(): ShaderColors {
  const style = getComputedStyle(document.documentElement);
  const value = (name: string) => style.getPropertyValue(`--${name}`).trim();
  return { bg: value("bg"), card: value("card"), text: value("text"), accent: value("accent") };
}

export function useReducedMotion(): boolean {
  const query =
    typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)");
  const [reduced, setReduced] = useState(query?.matches ?? false);
  useEffect(() => {
    if (!query) return;
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, [query]);
  return reduced;
}

/**
 * The shown theme's shader, drawn behind the sidebar and the board (decision 373). It moves
 * unless the system asks for less motion; with theme effects off on this device it is not
 * drawn at all. Its parent isolates it, so it sits under the parent's content.
 */
export function ThemeBackdrop() {
  const shader = useThemeEffects((s) => s.shader);
  const enabled = useThemeEffects((s) => s.enabled);
  const setProblem = useThemeEffects((s) => s.setProblem);
  const reduced = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = shader !== null && enabled;

  useEffect(() => {
    const root = document.documentElement;
    if (shown) root.dataset.cfShader = "on";
    else delete root.dataset.cfShader;
    return () => {
      delete root.dataset.cfShader;
    };
  }, [shown]);

  useEffect(() => {
    const element = canvas.current;
    if (!element || !shader || !enabled) return;
    let run: ShaderRun | null = runShader(element, shader, {
      colors: readColors(),
      moving: !reduced,
      failed: (reason) => {
        run = null;
        setProblem(reason);
      },
    });
    const recolor = () => run?.colors(readColors());
    window.addEventListener("codeforge:theme", recolor);
    return () => {
      window.removeEventListener("codeforge:theme", recolor);
      run?.stop();
    };
  }, [shader, enabled, reduced, setProblem]);

  if (!shown) return null;
  return (
    <div
      data-cf="backdrop"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-1"
      style={{ opacity: shader.opacity ?? 1 }}
    >
      <canvas ref={canvas} className="block h-full w-full" />
    </div>
  );
}
