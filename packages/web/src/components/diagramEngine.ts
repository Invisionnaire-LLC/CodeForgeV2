import DOMPurify from "dompurify";
import { mount } from "pele";

/**
 * The diagram renderer, every diagram type it knows, and what guards its output: one lazy
 * chunk, fetched by the first mermaid block (decision 236).
 */
let purifier: ReturnType<typeof DOMPurify> | null = null;

/**
 * The renderer escapes labels, and links and images are off. This is the second guard: the
 * SVG is parsed into an inert fragment and anything that could navigate, fetch or hold markup
 * is dropped before it reaches the page.
 */
function sanitize(svg: string): Node {
  purifier ??= DOMPurify(window);
  const clean = purifier.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["a", "image", "foreignObject", "style"],
    FORBID_ATTR: ["href", "xlink:href", "src", "srcset"],
    RETURN_DOM_FRAGMENT: true,
  });
  return clean ?? document.createDocumentFragment();
}

/** Draws `source` into `host`. `onResult` hears whether each drawing worked. Returns a stop. */
export function drawDiagram(
  host: HTMLElement,
  source: string,
  onResult: (drawn: boolean) => void,
): () => void {
  const mounted = mount(host, source, {
    links: false,
    images: false,
    zoom: false,
    // Keep the author's direction; a wide diagram scales down instead of turning.
    autoDirection: false,
    sanitize,
    onRender: () => onResult(true),
    onError: () => onResult(false),
  });
  return () => mounted.destroy();
}
