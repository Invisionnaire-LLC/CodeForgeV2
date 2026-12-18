import { THEME_EXTRA_TOKENS, THEME_TOKENS } from "@codeforge/contracts";

/**
 * The bridge between the thread and a page an agent shows in it (decision 238). The page runs
 * in a sandboxed frame with an origin of its own, so messages are all that pass: the theme goes
 * in, and "ready" and a height come out. Anything else a page posts is ignored.
 */
const MARK = "codeforgePage";

/** How tall a page's frame may be; past the most, the page scrolls inside its frame. */
export const PAGE_HEIGHT = { least: 40, most: 720 } as const;

/**
 * The variables a page is given: the theme's tokens, extra ones included (decision 368), and the
 * app's fonts and corner radii.
 */
const THEME_VARS = [
  ...[...THEME_TOKENS, ...THEME_EXTRA_TOKENS].map((token) => `--${token}`),
  "--font-ui",
  "--font-code",
  "--radius",
  "--radius-small",
];

/** The stored page and title a page item names, or null when the item does not name one. */
export function pagePayload(
  payload: Record<string, unknown>,
): { page: string; title: string } | null {
  const { page, title } = payload;
  if (typeof page !== "string" || !/^[0-9a-f]{64}$/.test(page)) return null;
  return { page, title: typeof title === "string" ? title : "" };
}

export type PageMessage = { type: "ready" } | { type: "size"; height: number };

/** What a page said, if it is one of the two things a page may say. */
export function pageMessage(data: unknown): PageMessage | null {
  if (typeof data !== "object" || data === null) return null;
  const message = data as Record<string, unknown>;
  if (message[MARK] !== 1) return null;
  if (message.type === "ready") return { type: "ready" };
  if (message.type !== "size") return null;
  const { height } = message;
  if (typeof height !== "number" || !Number.isFinite(height)) return null;
  return {
    type: "size",
    height: Math.min(PAGE_HEIGHT.most, Math.max(PAGE_HEIGHT.least, Math.ceil(height))),
  };
}

/**
 * The theme as a page receives it. `read` gives a variable's value on the app's root element,
 * `scheme` is the root's `color-scheme`, which is empty or both modes when the theme follows
 * the system.
 */
export function themeMessage(read: (name: string) => string, scheme: string, prefersDark: boolean) {
  const vars: Record<string, string> = {};
  for (const name of THEME_VARS) {
    const value = read(name).trim();
    if (value) vars[name] = value;
  }
  const one = scheme.trim();
  const mode = one === "dark" || one === "light" ? one : prefersDark ? "dark" : "light";
  return { [MARK]: 1, type: "theme", mode, vars } as const;
}
