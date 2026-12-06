/** A shortcut such as `Mod+Shift+D`: Mod is Ctrl on Windows and Linux, Cmd on macOS (14). */
export interface Shortcut {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** Lowercased `KeyboardEvent.key` (a letter, a digit, `` ` ``, `[`, `.`, `,` …). */
  key: string;
}

const NAMES: Record<string, string> = { esc: "escape", space: " " };

export function parseShortcut(text: string): Shortcut | null {
  const parts = text.split("+").map((p) => p.trim());
  // "Mod++" would name the plus key; not used by any default.
  const key = parts.pop()?.toLowerCase();
  if (!key) return null;
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  for (const m of mods) if (!["mod", "shift", "alt"].includes(m)) return null;
  return {
    mod: mods.has("mod"),
    shift: mods.has("shift"),
    alt: mods.has("alt"),
    key: NAMES[key] ?? key,
  };
}

/** The same shortcut written one way, so two spellings compare equal. */
export function normalizeShortcut(text: string): string | null {
  const s = parseShortcut(text);
  if (!s) return null;
  return [
    s.mod && "Mod",
    s.alt && "Alt",
    s.shift && "Shift",
    s.key.length === 1 ? s.key.toUpperCase() : s.key,
  ]
    .filter(Boolean)
    .join("+");
}

function isMac(platform = typeof navigator === "undefined" ? "" : navigator.platform) {
  return /mac|iphone|ipad/i.test(platform);
}

/** The key a keypress names, unshifted where the layout allows (Shift+D gives "d"). */
function eventKey(event: Pick<KeyboardEvent, "key" | "code">): string {
  if (/^Key[A-Z]$/.test(event.code)) return event.code.slice(3).toLowerCase();
  if (/^Digit\d$/.test(event.code)) return event.code.slice(5);
  return event.key.toLowerCase();
}

export function matches(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  shortcut: Shortcut,
  mac = isMac(),
): boolean {
  const mod = mac ? event.metaKey : event.ctrlKey;
  const other = mac ? event.ctrlKey : event.metaKey;
  return (
    mod === shortcut.mod &&
    !other &&
    event.shiftKey === shortcut.shift &&
    event.altKey === shortcut.alt &&
    eventKey(event) === shortcut.key
  );
}

/** A shortcut from a keypress, for recording a new binding; null for a bare modifier. */
export function shortcutFromEvent(
  event: Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  mac = isMac(),
): string | null {
  if (["control", "meta", "shift", "alt"].includes(event.key.toLowerCase())) return null;
  const key = eventKey(event);
  return normalizeShortcut(
    [
      (mac ? event.metaKey : event.ctrlKey) && "Mod",
      event.altKey && "Alt",
      event.shiftKey && "Shift",
      key === " " ? "Space" : key,
    ]
      .filter(Boolean)
      .join("+"),
  );
}

/** For display: ⌘⇧D on macOS, Ctrl+Shift+D elsewhere. */
export function formatShortcut(text: string, mac = isMac()): string {
  const s = parseShortcut(text);
  if (!s) return text;
  const key = s.key === "escape" ? "Esc" : s.key.length === 1 ? s.key.toUpperCase() : s.key;
  if (mac) return `${s.mod ? "⌘" : ""}${s.alt ? "⌥" : ""}${s.shift ? "⇧" : ""}${key}`;
  return [s.mod && "Ctrl", s.alt && "Alt", s.shift && "Shift", key].filter(Boolean).join("+");
}
