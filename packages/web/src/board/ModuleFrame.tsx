import type { CustomModuleView, PageUrlResult } from "@codeforge/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useClient } from "../client.tsx";
import { usePageTheme } from "../components/usePageTheme.ts";
import { useCall } from "../components/workspace/useCall.ts";
import { t } from "../i18n/t.ts";
import { moduleRequest, serviceFor, threadSnapshot } from "./moduleBridge.ts";
import type { ModuleContext } from "./modules.tsx";

/**
 * A module made in CodeForge, filling its tile (decision 319): its page in the same sandboxed
 * frame as `show_page`, answered through `moduleBridge`. A new page for the module loads afresh.
 */
export function ModuleFrame(props: { module: CustomModuleView; ctx: ModuleContext }) {
  return <Frame key={props.module.page} module={props.module} ctx={props.ctx} />;
}

function Frame(props: { module: CustomModuleView; ctx: ModuleContext }) {
  const { module, ctx } = props;
  const client = useClient();
  const { data, error } = useCall<PageUrlResult>("page.url", { page: module.page }, module.page);
  // The address is short-lived; the frame keeps the first one so the page is not reloaded.
  const [url, setUrl] = useState<string | null>(null);
  if (data && url === null) setUrl(data.url);
  const frame = useRef<HTMLIFrameElement>(null);
  usePageTheme(frame, url);

  const snapshot = useMemo(
    () => threadSnapshot(ctx.thread, ctx.instance),
    [ctx.thread, ctx.instance],
  );
  // Read by the message handler, which is set up once per page.
  const current = useRef({ module, threadId: ctx.thread.id, snapshot });
  current.current = { module, threadId: ctx.thread.id, snapshot };
  const watching = useRef(false);

  const post = (message: Record<string, unknown>) =>
    // The frame's origin is opaque, so no origin can be named.
    frame.current?.contentWindow?.postMessage({ codeforgePage: 1, ...message }, "*");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `post` reads only the frame's ref.
  useEffect(() => {
    if (url === null) return;
    const heard = (event: MessageEvent) => {
      // Only this module's own frame is listened to.
      if (event.source !== frame.current?.contentWindow) return;
      const request = moduleRequest(event.data);
      if (!request) return;
      const reply = (ok: boolean, value: unknown) => {
        if (request.id > 0) {
          post({ type: "reply", id: request.id, ok, ...(ok ? { value } : { error: value }) });
        }
      };
      const { module, threadId, snapshot } = current.current;
      const answer = serviceFor(request, module, threadId);
      if ("refuse" in answer) {
        reply(false, answer.refuse);
        return;
      }
      if ("local" in answer) {
        if (request.op === "watch") {
          watching.current = true;
          post({ type: "update", name: "thread", value: snapshot });
        } else reply(true, snapshot);
        return;
      }
      client.call(answer.method, answer.params).then(
        (value) => reply(true, value),
        (failure: unknown) =>
          reply(false, failure instanceof Error ? failure.message : String(failure)),
      );
    };
    window.addEventListener("message", heard);
    return () => window.removeEventListener("message", heard);
  }, [url, client]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `post` reads only the frame's ref.
  useEffect(() => {
    if (watching.current) post({ type: "update", name: "thread", value: snapshot });
  }, [snapshot]);

  if (error)
    return <p className="px-2.5 py-2 text-[12px] text-muted-foreground">{t("page.gone")}</p>;
  if (url === null) return null;
  return (
    <iframe
      ref={frame}
      className="block h-full w-full border-0"
      title={module.name}
      src={url}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
    />
  );
}
