import type { ArtifactList, ArtifactText, PageUrlResult } from "@codeforge/contracts";
import { Check, Copy, Download, Maximize2, MessageSquare, Minimize2, X } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { NativeSelect } from "~/components/ui/input.tsx";
import { cn } from "~/lib/utils.ts";
import { useAction } from "../commands/registry.ts";
import { ArtifactIcon, formatName } from "../components/ArtifactIcon.tsx";
import { copyText } from "../components/copyText.ts";
import { Markdown } from "../components/Markdown.tsx";
import { usePageTheme } from "../components/usePageTheme.ts";
import { useCall } from "../components/workspace/useCall.ts";
import { t } from "../i18n/t.ts";
import { CHAT_WIDTH, fileOf, type OpenArtifact, useArtifacts } from "./artifacts.ts";
import type { ModuleContext } from "./modules.tsx";
import { SheetView } from "./SheetView.tsx";
import { TILE_HEAD, TILE_TITLE } from "./tile.ts";

/**
 * The thread page while an artifact is open (decision 360): the chat in a narrow column beside
 * the sidebar and the artifact in all the space left. The board steps aside unchanged.
 */
export function ArtifactView(props: {
  ctx: ModuleContext;
  /** How many versions the thread has, so the list is read again when one is added. */
  saved: number;
}) {
  const { tabs, active, full, close, setFull } = useArtifacts();
  const shown = tabs.find((tab) => tab.id === active);
  const [dragging, setDragging] = useState(false);
  const size = full ? t("artifact.restore") : t("artifact.maximize");
  useAction("artifact.maximize", () => setFull(!full));
  useAction("artifact.close", close);
  return (
    <div className="flex min-h-0 min-w-0 flex-1" data-slot="board">
      {!full && (
        <>
          <ChatColumn ctx={props.ctx} />
          <ChatEdge onDragging={setDragging} />
        </>
      )}
      <section
        className="flex min-h-0 min-w-0 flex-1 flex-col bg-card"
        aria-label={t("artifact.title")}
      >
        <div className={cn(TILE_HEAD, "min-h-10 flex-none gap-1")}>
          <Tabs />
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={size}
            title={size}
            onClick={() => setFull(!full)}
          >
            {full ? (
              <Minimize2 size={14} aria-hidden="true" />
            ) : (
              <Maximize2 size={14} aria-hidden="true" />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("artifact.close")}
            title={t("artifact.close")}
            onClick={close}
          >
            <X size={15} aria-hidden="true" />
          </Button>
        </div>
        {/* A frame would take the pointer while the edge is dragged over it. */}
        <div className={cn("flex min-h-0 flex-1 flex-col", dragging && "pointer-events-none")}>
          {shown &&
            (shown.version === null ? (
              <PageView key={shown.page} artifact={shown} />
            ) : (
              <Saved
                key={shown.id}
                artifact={shown}
                version={shown.version}
                threadId={props.ctx.thread.id}
                saved={props.saved}
              />
            ))}
        </div>
      </section>
    </div>
  );
}

function ChatColumn(props: { ctx: ModuleContext }) {
  const width = useArtifacts((s) => s.chatWidth);
  return (
    <section
      className="flex min-h-0 max-w-1/2 flex-none flex-col bg-card max-[900px]:hidden"
      style={{ width }}
      aria-label={t("module.chat")}
    >
      <div className={cn(TILE_HEAD, "min-h-10 flex-none")}>
        <span className={TILE_TITLE}>
          <MessageSquare size={14} aria-hidden="true" />
        </span>
        {props.ctx.chatHead}
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{props.ctx.chat}</div>
    </section>
  );
}

/** The line between the chat and the artifact: a drag or the arrow keys move it. */
function ChatEdge(props: { onDragging(on: boolean): void }) {
  const { chatWidth, setChatWidth } = useArtifacts();
  const drag = useRef<{ from: number; width: number } | null>(null);
  const stop = () => {
    drag.current = null;
    props.onDragging(false);
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a window splitter that takes focus, which <hr> cannot be
    <div
      className="relative z-4 w-px flex-none cursor-ew-resize touch-none bg-border after:absolute after:inset-y-0 after:-inset-x-1 after:content-[''] hover:bg-primary focus-visible:bg-primary max-[900px]:hidden"
      role="separator"
      aria-orientation="vertical"
      aria-label={t("artifact.resize")}
      aria-valuenow={chatWidth}
      aria-valuemin={CHAT_WIDTH.least}
      aria-valuemax={CHAT_WIDTH.most}
      title={t("artifact.resize")}
      tabIndex={0}
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { from: e.clientX, width: chatWidth };
        props.onDragging(true);
      }}
      onPointerMove={(e) => {
        if (drag.current) setChatWidth(drag.current.width + e.clientX - drag.current.from);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onDoubleClick={() => setChatWidth(CHAT_WIDTH.start)}
      onKeyDown={(e: KeyboardEvent) => {
        const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
        if (step) setChatWidth(chatWidth + step);
      }}
    />
  );
}

function Tabs() {
  const { threadId, tabs, active, open, closeTab } = useArtifacts();
  return (
    <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]">
      {tabs.map((tab) => {
        const name = tab.title || t("page.untitled");
        return (
          <span
            key={tab.id}
            className={cn(
              "inline-flex flex-none items-center rounded-sm border border-transparent text-[13px] text-muted-foreground",
              tab.id === active && "border-border bg-secondary text-foreground",
            )}
          >
            <button
              type="button"
              className="inline-flex max-w-60 cursor-pointer items-center gap-1.5 py-1 pl-2.5"
              aria-pressed={tab.id === active}
              onClick={() => threadId && open(threadId, tab)}
            >
              <ArtifactIcon format={tab.format} size={14} />
              <span className="truncate">{name}</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("artifact.closeTab", { name })}
              onClick={() => closeTab(tab.id)}
            >
              <X size={13} aria-hidden="true" />
            </Button>
          </span>
        );
      })}
    </div>
  );
}

/** One version of an artifact, with its bar: the versions, Copy and Download. */
function Saved(props: {
  artifact: OpenArtifact;
  version: number;
  threadId: ModuleContext["thread"]["id"];
  saved: number;
}) {
  const { artifact, version, threadId } = props;
  const open = useArtifacts((s) => s.open);
  const list = useCall<ArtifactList>(
    "artifact.list",
    { threadId },
    `${threadId}:${props.saved}:${version}`,
  );
  const content = useCall<ArtifactText>(
    "artifact.read",
    { threadId, artifact: artifact.id, version },
    `${artifact.id}:${version}`,
  );
  const [copied, setCopied] = useState(false);
  const versions = list.data?.artifacts.find((a) => a.id === artifact.id)?.versions ?? [];
  const text = content.loading ? null : (content.data?.text ?? null);
  const copy = () => {
    if (text === null) return;
    void copyText(text).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };
  const download = () => {
    if (text === null) return;
    const { name, type } = fileOf(artifact.title, artifact.format);
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  useAction("artifact.copy", copy, { enabled: text !== null });
  useAction("artifact.download", download, { enabled: text !== null });
  return (
    <>
      <div className="flex min-h-9 flex-none items-center gap-1 border-b border-border px-3 text-[12.5px] text-muted-foreground">
        <span className="flex-1">{formatName(artifact.format)}</span>
        <NativeSelect
          className="h-7 w-auto text-[12.5px]"
          aria-label={t("artifact.versions")}
          value={version}
          onChange={(e) => {
            const next = versions.find((v) => v.version === Number(e.target.value));
            if (next) open(threadId, { ...artifact, version: next.version, page: next.page });
          }}
        >
          {(versions.some((v) => v.version === version) ? versions : [{ version }]).map((v) => (
            <option key={v.version} value={v.version}>
              {t("artifact.version", { version: v.version })}
            </option>
          ))}
        </NativeSelect>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={copied ? t("artifact.copied") : t("artifact.copy")}
          title={t("artifact.copy")}
          disabled={text === null}
          onClick={copy}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("artifact.download")}
          title={t("artifact.download")}
          disabled={text === null}
          onClick={download}
        >
          <Download size={14} aria-hidden="true" />
        </Button>
      </div>
      {artifact.format === "html" && <PageView key={artifact.page} artifact={artifact} />}
      {artifact.format !== "html" && content.error && <Gone />}
      {artifact.format === "markdown" && text !== null && (
        <div className="min-h-0 flex-1 overflow-auto">
          <article className="assistant-text mx-auto max-w-180 px-8 py-10 text-[15px]">
            <Markdown text={text} />
          </article>
        </div>
      )}
      {artifact.format === "csv" && text !== null && (
        <SheetView text={text} title={artifact.title} />
      )}
    </>
  );
}

const Gone = () => <p className="m-auto text-muted-foreground">{t("page.gone")}</p>;

/** A page at full size, in the same sandboxed frame the thread uses (decision 238). */
function PageView(props: { artifact: OpenArtifact }) {
  const { page, title } = props.artifact;
  const { data, error } = useCall<PageUrlResult>("page.url", { page }, page);
  // The address is short-lived and asked for again after a reconnect; the frame keeps the first
  // one, so a page is not reloaded under the reader.
  const [url, setUrl] = useState<string | null>(null);
  if (data && url === null) setUrl(data.url);
  const frame = useRef<HTMLIFrameElement>(null);
  usePageTheme(frame, url);
  if (url === null) return error ? <Gone /> : null;
  return (
    <iframe
      ref={frame}
      className="block min-h-0 w-full flex-1 border-0"
      title={title || t("page.untitled")}
      src={url}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
    />
  );
}
