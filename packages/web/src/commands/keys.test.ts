import { describe, expect, it } from "vitest";
import {
  formatShortcut,
  matches,
  normalizeShortcut,
  parseShortcut,
  shortcutFromEvent,
} from "./keys.ts";
import { bindingOf, conflicts } from "./registry.ts";

const key = (
  k: string,
  code: string,
  mods: Partial<Record<"ctrl" | "meta" | "shift" | "alt", boolean>> = {},
) => ({
  key: k,
  code,
  ctrlKey: mods.ctrl ?? false,
  metaKey: mods.meta ?? false,
  shiftKey: mods.shift ?? false,
  altKey: mods.alt ?? false,
});

describe("shortcuts (14)", () => {
  it("matches Mod as Ctrl on Windows and Linux and Cmd on macOS, by physical letter", () => {
    const s = parseShortcut("Mod+Shift+D");
    if (!s) throw new Error("parse");
    expect(matches(key("D", "KeyD", { ctrl: true, shift: true }), s, false)).toBe(true);
    expect(matches(key("D", "KeyD", { meta: true, shift: true }), s, true)).toBe(true);
    expect(matches(key("D", "KeyD", { ctrl: true, shift: true }), s, true)).toBe(false);
    expect(matches(key("d", "KeyD", { ctrl: true }), s, false)).toBe(false);
    const backtick = parseShortcut("Mod+`");
    if (!backtick) throw new Error("parse");
    expect(matches(key("`", "Backquote", { ctrl: true }), backtick, false)).toBe(true);
  });

  it("records, normalizes and shows shortcuts", () => {
    expect(shortcutFromEvent(key("k", "KeyK", { ctrl: true }), false)).toBe("Mod+K");
    expect(shortcutFromEvent(key("Control", "ControlLeft", { ctrl: true }), false)).toBeNull();
    expect(normalizeShortcut("shift+mod+e")).toBe("Mod+Shift+E");
    expect(formatShortcut("Mod+Alt+B", false)).toBe("Ctrl+Alt+B");
    expect(formatShortcut("Mod+Shift+F", true)).toBe("⌘⇧F");
    expect(parseShortcut("Hyper+K")).toBeNull();
  });

  it("uses defaults, honours overrides and unbinding, and finds clashes", () => {
    expect(bindingOf("palette.open", {})).toBe("Mod+K");
    expect(bindingOf("palette.open", { "palette.open": "Mod+P" })).toBe("Mod+P");
    expect(bindingOf("palette.open", { "palette.open": null })).toBeNull();
    expect(conflicts({})).toEqual({});
    expect(conflicts({ "run.retry": "Mod+K" })).toEqual({ "Mod+K": ["palette.open", "run.retry"] });
  });
});
