import { describe, expect, it } from "vitest";
import { PAGE_HEIGHT, pageMessage, pagePayload, themeMessage } from "./pageBridge.ts";

describe("a page shown in a thread talks to it through a narrow bridge (decision 238)", () => {
  it("reads the page's name and title from its item, and nothing from a malformed one", () => {
    const page = "a".repeat(64);
    expect(pagePayload({ page, title: "Sales", bytes: 120 })).toEqual({ page, title: "Sales" });
    expect(pagePayload({ page, bytes: 120 })).toEqual({ page, title: "" });
    expect(pagePayload({ page: "../../etc/passwd", title: "x" })).toBeNull();
    expect(pagePayload({ title: "x" })).toBeNull();
  });

  it("takes only its two messages from a page, with a height it can use", () => {
    const from = (message: object) => pageMessage({ codeforgePage: 1, ...message });
    expect(from({ type: "ready" })).toEqual({ type: "ready" });
    expect(from({ type: "size", height: 312.4 })).toEqual({ type: "size", height: 313 });
    // A page cannot make itself vanish or take over the thread.
    expect(from({ type: "size", height: 0 })).toEqual({ type: "size", height: PAGE_HEIGHT.least });
    expect(from({ type: "size", height: 1e9 })).toEqual({ type: "size", height: PAGE_HEIGHT.most });
    for (const height of [Number.NaN, Number.POSITIVE_INFINITY, "300", null, undefined]) {
      expect(from({ type: "size", height }), String(height)).toBeNull();
    }
    expect(from({ type: "navigate", url: "https://example.com" })).toBeNull();
    expect(pageMessage({ type: "ready" })).toBeNull();
    expect(pageMessage("ready")).toBeNull();
    expect(pageMessage(null)).toBeNull();
  });

  it("sends the theme's colours and fonts under the names the app's stylesheet uses", () => {
    const values: Record<string, string> = {
      "--bg": " #101014 ",
      "--text": "#f4f4f5",
      "--accent": "#7aa2f7",
      "--font-ui": "system-ui",
    };
    const message = themeMessage((name) => values[name] ?? "", "dark", false);
    expect(message.codeforgePage).toBe(1);
    expect(message.type).toBe("theme");
    expect(message.mode).toBe("dark");
    expect(message.vars).toEqual({
      "--bg": "#101014",
      "--text": "#f4f4f5",
      "--accent": "#7aa2f7",
      "--font-ui": "system-ui",
    });
  });

  it("names the mode in use when the theme follows the system", () => {
    const none = () => "";
    expect(themeMessage(none, "light dark", true).mode).toBe("dark");
    expect(themeMessage(none, "light dark", false).mode).toBe("light");
    expect(themeMessage(none, "", true).mode).toBe("dark");
    expect(themeMessage(none, "light", true).mode).toBe("light");
    expect(themeMessage(none, "dark", false).mode).toBe("dark");
  });
});
