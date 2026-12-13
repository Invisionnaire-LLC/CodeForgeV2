import {
  type AskId,
  type CustomModuleView,
  type FilesImageResult,
  hasPower,
  type PageUrlResult,
  type UsageLimit,
} from "@codeforge/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useClient } from "../client.tsx";
import { usePageTheme } from "../components/usePageTheme.ts";
import { useCall } from "../components/workspace/useCall.ts";
import { t } from "../i18n/t.ts";
import {
  changedItems,
  feedAsk,
  feedItem,
  feedRun,
  type LocalAnswer,
  moduleRequest,
  runningRun,
  serviceFor,
  threadSnapshot,
} from "./moduleBridge.ts";
import type { ModuleContext } from "./modules.tsx";

/** The largest image a module reads, in bytes. */
const IMAGE_LIMIT = 8 * 1024 * 1024;
const NO_LIMITS: readonly UsageLimit[] = [];

/**
 * A module made in CodeForge, filling its tile (decisions 319, 323): its page in the same
 * sandboxed frame as `show_page`, answered through `moduleBridge`. A new page for the module, or
 * the network switched on or off, loads it afresh.
 */
export function ModuleFrame(props: { module: CustomModuleView; ctx: ModuleContext }) {
  const network = hasPower(props.module, "network");
  return (
    <Frame
      key={`${props.module.page}:${network}`}
      module={props.module}
      network={network}
      ctx={props.ctx}
    />
  );
}

type Watched = "thread" | "limits" | "items" | "runs" | "asks";

function Frame(props: { module: CustomModuleView; network: boolean; ctx: ModuleContext }) {
  const { module, ctx, network } = props;
  const client = useClient();
  const { data, error } = useCall<PageUrlResult>(
    "page.url",
    { page: module.page, moduleId: module.id },
    `${module.page}:${network}`,
  );
  // The address is short-lived; the frame keeps the first one so the page is not reloaded.
  const [url, setUrl] = useState<string | null>(null);
  if (data && url === null) setUrl(data.url);
  const frame = useRef<HTMLIFrameElement>(null);
  usePageTheme(frame, url);

  const snapshot = useMemo(
    () => threadSnapshot(ctx.thread, ctx.instance),
    [ctx.thread, ctx.instance],
  );
  const limits = ctx.instance?.limits ?? NO_LIMITS;
  // Read by the message handler, which is set up once per page.
  const current = useRef({ module, ctx, snapshot, limits });
  current.current = { module, ctx, snapshot, limits };
  const watching = useRef(new Set<Watched>());

  const post = (message: Record<string, unknown>) =>
    // The frame's origin is opaque, so no origin can be named.
    frame.current?.contentWindow?.postMessage({ codeforgePage: 1, ...message }, "*");

  // biome-ignore lint/correctness/useExhaustiveDependencies: `post` reads only the frame's ref.
  useEffect(() => {
    if (url === null) return;
    const store = current.current.ctx.ui.store;
    // What each watch gets first, and what a read gets.
    const whole = (name: Watched): unknown => {
      const { snapshot, limits } = current.current;
      const state = store.getState();
      switch (name) {
        case "thread":
          return snapshot;
        case "limits":
          return limits;
        case "items":
          return Object.values(state.items)
            .sort((a, b) => a.sequence - b.sequence)
            .map(feedItem);
        case "runs":
          return Object.values(state.runs)
            .sort((a, b) => a.ordinal - b.ordinal)
            .map(feedRun);
        case "asks":
          return Object.values(state.asks).map(feedAsk);
      }
    };

    const local = async (answer: LocalAnswer): Promise<unknown> => {
      const { ctx } = current.current;
      switch (answer.local) {
        case "compose":
          ctx.ui.appendToDraft(answer.text);
          return { ok: true };
        case "preview":
          ctx.ui.showPreview(answer.url);
          return { ok: true };
        case "stop": {
          const run = runningRun(store.getState().runs);
          if (!run) return { ok: true, stopped: false };
          const result = await client.command("run.interrupt", {
            threadId: ctx.thread.id,
            runId: run.id,
          });
          if (result.status === "rejected") throw new Error(result.error.message);
          return { ok: true, stopped: true };
        }
        case "image": {
          const { url } = (await client.call("files.image", {
            threadId: ctx.thread.id,
            path: answer.path,
          })) as FilesImageResult;
          const response = await fetch(url);
          if (!response.ok) throw new Error("That image could not be read.");
          const blob = await response.blob();
          if (blob.size > IMAGE_LIMIT) throw new Error("That image is over 8 MB.");
          return await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result));
            reader.onerror = () => reject(new Error("That image could not be read."));
            reader.readAsDataURL(blob);
          });
        }
        default:
          return whole(answer.local);
      }
    };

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
      const fail = (failure: unknown) =>
        reply(false, failure instanceof Error ? failure.message : String(failure));
      const { module, ctx } = current.current;
      const answer = serviceFor(request, module, ctx.thread.id);
      if ("refuse" in answer) {
        reply(false, answer.refuse);
        return;
      }
      if ("local" in answer) {
        if (request.op === "watch") {
          const name = answer.local as Watched;
          watching.current.add(name);
          post({ type: "update", name, value: whole(name) });
          return;
        }
        local(answer).then((value) => reply(true, value), fail);
        return;
      }
      if ("command" in answer) {
        // A module answers only the approvals of the thread it is shown on.
        if (
          answer.command === "ask.respond" &&
          !store.getState().asks[answer.payload.askId as AskId]
        ) {
          reply(false, "There is no such question in this thread.");
          return;
        }
        client.command(answer.command, answer.payload as never).then((result) => {
          if (result.status === "rejected") reply(false, result.error.message);
          else reply(true, { ok: true });
        }, fail);
        return;
      }
      client.call(answer.method, answer.params).then((value) => reply(true, value), fail);
    };
    window.addEventListener("message", heard);
    // The feed: what changed in the thread page's store, to the pages watching it.
    const unsubscribe = store.subscribe((state, before) => {
      const watched = watching.current;
      if (watched.has("items") && state.items !== before.items) {
        const changed = changedItems(state.items, before.items);
        if (changed.length > 0)
          post({ type: "update", name: "items", value: changed.map(feedItem) });
      }
      if (watched.has("runs") && state.runs !== before.runs) {
        post({ type: "update", name: "runs", value: whole("runs") });
      }
      if (watched.has("asks") && state.asks !== before.asks) {
        post({ type: "update", name: "asks", value: whole("asks") });
      }
    });
    return () => {
      window.removeEventListener("message", heard);
      unsubscribe();
    };
  }, [url, client]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `post` reads only the frame's ref.
  useEffect(() => {
    if (watching.current.has("thread")) post({ type: "update", name: "thread", value: snapshot });
  }, [snapshot]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `post` reads only the frame's ref.
  useEffect(() => {
    if (watching.current.has("limits")) post({ type: "update", name: "limits", value: limits });
  }, [limits]);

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
