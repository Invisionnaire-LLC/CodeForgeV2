import type { ItemView, PageUrlResult } from "@codeforge/contracts";
import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/t.ts";
import { PAGE_HEIGHT, pageMessage, pagePayload, themeMessage } from "./pageBridge.ts";
import { useCall } from "./workspace/useCall.ts";

/**
 * A page an agent showed with `show_page`, in a sandboxed frame (decision 238). The frame may
 * run the page's script and nothing else: it has an origin of its own, so the app's storage,
 * device token and addresses are out of its reach. Only the theme goes in, and a height comes
 * out.
 */
export function PageFrame(props: { item: ItemView }) {
  const named = pagePayload(props.item.payload);
  const { data, error } = useCall<PageUrlResult>(
    "page.url",
    { page: named?.page },
    named?.page ?? null,
  );
  // The address is short-lived and asked for again after a reconnect; the frame keeps the
  // first one, so a page is not reloaded under the reader.
  const [url, setUrl] = useState<string | null>(null);
  if (data && url === null) setUrl(data.url);
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number>(PAGE_HEIGHT.least);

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
      const message = pageMessage(event.data);
      if (message?.type === "ready") sendTheme();
      else if (message?.type === "size") setHeight(message.height);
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
  }, [url]);

  const title = named?.title || t("page.untitled");
  return (
    <section className="my-2 mx-0 border border-border rounded-sm bg-card overflow-hidden">
      <header className="text-[12px] py-1.5 px-3 text-muted-foreground border-b border-border">
        {title}
      </header>
      {(named === null || error) && (
        <p className="text-muted-foreground text-[12px]">{t("page.gone")}</p>
      )}
      {url !== null && (
        <iframe
          ref={frame}
          className="block w-full border-0"
          title={title}
          src={url}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          loading="lazy"
          style={{ height }}
        />
      )}
    </section>
  );
}
