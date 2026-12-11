import { afterEach, describe, expect, it, vi } from "vitest";
import { layerFor, raise } from "./topLayer.ts";

/** Just enough of an element: what `layerFor` and `raise` ask of one. */
function element(within: object | null = null) {
  const attributes = new Map<string, string>();
  let shown = false;
  return {
    isConnected: true,
    closest: () => within,
    hasAttribute: (name: string) => attributes.has(name),
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    getAttribute: (name: string) => attributes.get(name),
    matches: () => shown,
    showPopover: vi.fn(() => {
      shown = true;
    }),
  };
}

function page(open: object[]) {
  const body = { body: true };
  vi.stubGlobal("document", { body, querySelectorAll: () => open });
  return body;
}

afterEach(() => vi.unstubAllGlobals());

describe("floating panels over modal windows (decision 304)", () => {
  it("draws a panel in the window it opens from, else the window on top, else the page", () => {
    const first = { dialog: 1 };
    const top = { dialog: 2 };
    const body = page([first, top]);
    expect(layerFor(element(first) as unknown as Element)).toBe(first);
    expect(layerFor(element() as unknown as Element)).toBe(top);
    expect(layerFor(null)).toBe(top);
    page([]);
    expect(layerFor(element() as unknown as Element)).not.toBe(top);
    expect(layerFor()).toBe((document as unknown as { body: object }).body);
    expect(body).not.toBe(document.body);
  });

  it("puts the panel on the top layer once, as a manual popover", () => {
    const panel = element();
    raise(panel as unknown as HTMLElement);
    raise(panel as unknown as HTMLElement);
    expect(panel.getAttribute("popover")).toBe("manual");
    expect(panel.showPopover).toHaveBeenCalledTimes(1);
  });
});
