import { useEffect, useRef } from "react";
import { useThemeEffects } from "../theme/apply.ts";
import { useReducedMotion } from "./ThemeBackdrop.tsx";

/**
 * The shown theme's particles (decision 379), on one canvas over the app that the pointer goes
 * through, under menus and dialogs. The engine loads only when a theme has emitters; nothing is
 * drawn when the system asks for less motion or theme effects are off on this device.
 */
export function ThemeParticles() {
  const particles = useThemeEffects((s) => s.particles);
  const enabled = useThemeEffects((s) => s.enabled);
  const reduced = useReducedMotion();
  const canvas = useRef<HTMLCanvasElement>(null);
  const shown = particles !== null && enabled && !reduced;

  useEffect(() => {
    const element = canvas.current;
    if (!element || !shown || !particles) return;
    let stop: (() => void) | null = null;
    let gone = false;
    void import("../theme/particles.ts").then(({ runParticles }) => {
      if (!gone) stop = runParticles(element, particles.emitters, particles.images);
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [shown, particles]);

  if (!shown) return null;
  return (
    <div data-cf="particles" aria-hidden="true" className="pointer-events-none fixed inset-0 z-20">
      <canvas ref={canvas} className="block h-full w-full" />
    </div>
  );
}
