import type { ItemView, PageUrlResult } from "@codeforge/contracts";
import { PanelRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { artifactOf, useArtifacts } from "../board/artifacts.ts";
import { t } from "../i18n/t.ts";
import { PAGE_HEIGHT, pageMessage, pagePayload } from "./pageBridge.ts";
import { usePageTheme } from "./usePageTheme.ts";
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

  usePageTheme(frame, url);
  useEffect(() => {
    if (url === null) return;
    const heard = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      const message = pageMessage(event.data);
      if (message?.type === "size") setHeight(message.height);
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [url]);

  const artifact = artifactOf(props.item);
  const open = useArtifacts((s) => s.open);
  const title = named?.title || t("page.untitled");
  return (
    <section className="my-2 mx-0 border border-border rounded-sm bg-card overflow-hidden">
      <header className="flex items-center gap-2 text-[12px] py-1 pr-1.5 pl-3 text-muted-foreground border-b border-border">
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {artifact && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("artifact.openBeside")}
            title={t("artifact.openBeside")}
            onClick={() => open(props.item.threadId, artifact)}
          >
            <PanelRight size={14} aria-hidden="true" />
          </Button>
        )}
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
