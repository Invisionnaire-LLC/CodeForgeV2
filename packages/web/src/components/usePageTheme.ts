import { type RefObject, useEffect } from "react";
import { pageMessage, themeMessage } from "./pageBridge.ts";

/**
 * Sends the app's theme into a page's sandboxed frame when the page says it is ready, and again
 * whenever the theme or the system's light or dark mode changes (decisions 238, 319).
 */
export function usePageTheme(frame: RefObject<HTMLIFrameElement | null>, url: string | null) {
  useEffect(() => {
    if (url === null) return;
    const sendTheme = () => {
      const style = getComputedStyle(document.documentElement);
      const message = themeMessage(
        (name) => style.getPropertyValue(name),
        document.documentElement.style.colorScheme,
        window.matchMedia("(prefers-color-scheme: dark)").matches,
      );
      // The frame's origin is opaque, so no origin can be named; the message holds colours only.
      frame.current?.contentWindow?.postMessage(message, "*");
    };
    const heard = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (pageMessage(event.data)?.type === "ready") sendTheme();
    };
    const scheme = window.matchMedia("(prefers-color-scheme: dark)");
    window.addEventListener("message", heard);
    window.addEventListener("codeforge:theme", sendTheme);
    scheme.addEventListener("change", sendTheme);
    return () => {
      window.removeEventListener("message", heard);
      window.removeEventListener("codeforge:theme", sendTheme);
      scheme.removeEventListener("change", sendTheme);
    };
  }, [frame, url]);
}
