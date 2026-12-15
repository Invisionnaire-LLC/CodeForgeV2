import { uploadAttachment } from "@codeforge/client-runtime";
import {
  ATTACHMENT_LIMITS,
  type AttachmentId,
  type AttachmentRef,
  type AttachmentUrls,
  attachmentProblem,
} from "@codeforge/contracts";
import { FileText, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "~/components/ui/button.tsx";
import { cn } from "~/lib/utils.ts";
import { desktop, deviceToken, useClient, useConnection } from "../client.tsx";
import { errorText, formatBytes, t } from "../i18n/t.ts";
import { readDraft, writeDraft } from "./drafts.ts";
import { ImageViewer } from "./ImageViewer.tsx";

/** How often a message asks for new addresses when its images do not load. */
const MOST_TRIES = 3;

export interface DraftAttachment {
  key: string;
  name: string;
  size: number;
  kind: "image" | "file";
  /** A local preview, before and after upload. */
  preview: string | null;
  status: "uploading" | "ready" | "error";
  ref: AttachmentRef | null;
  error: string | null;
}

let counter = 0;

/** Images arrive from the clipboard without a name: give them one with the right extension. */
function nameOf(file: File): string {
  if (file.name) return file.name;
  const ext = file.type.split("/")[1]?.replace("jpeg", "jpg") ?? "bin";
  counter += 1;
  return `pasted-${counter}.${ext}`;
}

/** Previews made on this page are object URLs; a restored image's is the server's signed URL. */
function release(preview: string | null) {
  if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
}

/** Uploads a draft kept from an earlier visit, as the server still had them then. */
function restore(refs: readonly AttachmentRef[]): DraftAttachment[] {
  return refs.map((ref) => {
    counter += 1;
    return {
      key: `att-${counter}`,
      name: ref.name,
      size: ref.size,
      kind: ref.kind,
      preview: null,
      status: "ready",
      ref,
      error: null,
    };
  });
}

const readyRefs = (items: readonly DraftAttachment[]) =>
  items.flatMap((i) => (i.status === "ready" && i.ref ? [i.ref] : []));

/**
 * The composer's attachments (S18): limits checked before upload, previews, remove buttons, and
 * an upload per file to the data directory as soon as it is added. The uploads are kept with the
 * thread's draft and come back with it (decision 318).
 */
export function useAttachmentDraft(threadId: string, accepts: { images: boolean; files: boolean }) {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const [items, setItems] = useState<DraftAttachment[]>(() =>
    restore(readDraft(threadId).attachments),
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const mounted = useRef(true);

  // Previews are object URLs: release them when they leave.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const item of itemsRef.current) release(item.preview);
    };
  }, []);

  useEffect(() => writeDraft(threadId, { attachments: readyRefs(items) }), [threadId, items]);

  // Restored uploads are checked once the server is reachable: the server drops one no message
  // used after a day, and a restored image's preview is a signed URL.
  const unchecked = useRef(items.map((i) => i.key));
  useEffect(() => {
    const keys = unchecked.current;
    const ids = itemsRef.current.flatMap((i) => (keys.includes(i.key) && i.ref ? [i.ref.id] : []));
    if (!live || ids.length === 0) return;
    let current = true;
    client.call("attachment.urls", { ids }).then(
      (r) => {
        if (!current) return;
        unchecked.current = [];
        const { urls } = r as AttachmentUrls;
        setItems((list) =>
          list.map((i) => {
            if (!keys.includes(i.key) || !i.ref) return i;
            const url = urls[i.ref.id];
            if (!url) return { ...i, status: "error", error: t("attach.gone") };
            return i.kind === "image" ? { ...i, preview: url } : i;
          }),
        );
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, live]);

  const patch = useCallback(
    (key: string, next: Partial<DraftAttachment>) =>
      setItems((list) => list.map((i) => (i.key === key ? { ...i, ...next } : i))),
    [],
  );

  const add = useCallback(
    async (files: readonly File[]) => {
      for (const file of files) {
        const name = nameOf(file);
        const problem = attachmentProblem(name, file.type, file.size);
        const isImage = (ATTACHMENT_LIMITS.imageTypes as readonly string[]).includes(file.type);
        counter += 1;
        const key = `att-${counter}`;
        const refused =
          problem !== null
            ? errorText(problem)
            : isImage
              ? accepts.images
                ? null
                : t("attach.noImages")
              : accepts.files
                ? null
                : t("attach.noFiles");
        const preview = isImage && !refused ? URL.createObjectURL(file) : null;
        const item: DraftAttachment = {
          key,
          name,
          size: file.size,
          kind: isImage ? "image" : "file",
          preview,
          status: refused ? "error" : "uploading",
          ref: null,
          error: refused,
        };
        setItems((list) =>
          list.length >= ATTACHMENT_LIMITS.perMessage
            ? [...list, { ...item, status: "error", error: t("attach.tooMany") }]
            : [...list, item],
        );
        if (refused || itemsRef.current.length >= ATTACHMENT_LIMITS.perMessage) continue;
        const token = desktop ? await desktop.getToken() : deviceToken.get();
        const result = await uploadAttachment(window.location.origin, token, file, name).catch(
          () => ({ ok: false as const, code: "offline", message: "" }),
        );
        if (result.ok && !mounted.current) {
          // Finished after the thread was left: it still joins the draft.
          const kept = readDraft(threadId).attachments;
          writeDraft(threadId, { attachments: [...kept, result.ref] });
        } else if (result.ok) patch(key, { status: "ready", ref: result.ref });
        else patch(key, { status: "error", error: errorText(result.code) });
      }
    },
    [accepts.files, accepts.images, patch, threadId],
  );

  const remove = (key: string) =>
    setItems((list) => {
      const gone = list.find((i) => i.key === key);
      release(gone?.preview ?? null);
      return list.filter((i) => i.key !== key);
    });

  const clear = () => {
    for (const item of itemsRef.current) release(item.preview);
    setItems([]);
  };

  return {
    items,
    add,
    remove,
    clear,
    uploading: items.some((i) => i.status === "uploading"),
    readyIds: readyRefs(items).map((ref) => ref.id),
  };
}

export function AttachmentChips(props: {
  items: readonly DraftAttachment[];
  onRemove(key: string): void;
  className?: string;
}) {
  const [shownKey, setShownKey] = useState<string | null>(null);
  const shown = props.items.find((item) => item.key === shownKey);
  if (props.items.length === 0) return null;
  return (
    <ul className={cn("m-0 flex list-none flex-wrap gap-1.5 p-0 mb-1.5", props.className)}>
      {props.items.map((item) => (
        <li
          key={item.key}
          className={cn(
            "inline-flex max-w-65 items-center gap-2 rounded-sm border border-border bg-card px-1.5 py-1",
            item.status === "error" && "border-destructive",
            item.status === "uploading" && "opacity-70",
          )}
        >
          {item.preview ? (
            <button
              type="button"
              className="shrink-0 cursor-zoom-in border-0 bg-transparent p-0"
              aria-label={t("item.imageOpen", { name: item.name })}
              onClick={() => setShownKey(item.key)}
            >
              <img
                src={item.preview}
                alt=""
                className="block w-9 h-9 [object-fit:cover] rounded-[4px]"
              />
            </button>
          ) : (
            <span
              className="inline-flex justify-center w-6 text-muted-foreground"
              aria-hidden="true"
            >
              <FileText size={16} />
            </span>
          )}
          <span className="flex flex-col min-w-0">
            <span className="text-[12.5px] overflow-hidden text-ellipsis whitespace-nowrap">
              {item.name}
            </span>
            <span className="text-[12px] text-muted-foreground">
              {item.status === "uploading"
                ? t("attach.uploading")
                : item.error
                  ? item.error
                  : formatBytes(item.size)}
            </span>
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t("attach.remove", { name: item.name })}
            title={t("attach.remove", { name: item.name })}
            onClick={() => props.onRemove(item.key)}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </li>
      ))}
      {shown?.preview && (
        <ImageViewer
          src={shown.preview}
          name={shown.name}
          onClose={() => setShownKey(null)}
          among={{
            keys: props.items.filter((item) => item.preview).map((item) => item.key),
            at: shown.key,
            show: setShownKey,
          }}
        />
      )}
    </ul>
  );
}

/** A sent message's attachments: images through short-lived signed URLs, files as chips. */
export function MessageAttachments(props: { attachments: readonly AttachmentRef[] }) {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [tries, setTries] = useState(0);
  const [shownId, setShownId] = useState<string | null>(null);
  const shown = props.attachments.find((a) => a.id === shownId);
  const ids = props.attachments.map((a) => a.id).join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another try asks again.
  useEffect(() => {
    if (!live || ids === "") return;
    let current = true;
    client.call("attachment.urls", { ids: ids.split(",") }).then(
      (r) => {
        if (current) setUrls((r as AttachmentUrls).urls);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, ids, live, tries]);
  if (props.attachments.length === 0) return null;
  // An address lasts ten minutes, and the image may be opened later than that.
  const again = () => setTries((n) => Math.min(n + 1, MOST_TRIES));
  return (
    <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0 -mt-1.5 mb-3 justify-end">
      {props.attachments.map((a) => {
        const url = urls[a.id as AttachmentId];
        return (
          <li
            key={a.id}
            className="inline-flex max-w-65 items-center gap-2 rounded-sm border border-border bg-card px-1.5 py-1"
          >
            {a.kind === "image" && url ? (
              <button
                type="button"
                className="cursor-zoom-in border-0 bg-transparent p-0"
                aria-label={t("item.imageOpen", { name: a.name })}
                onClick={() => setShownId(a.id)}
              >
                <img
                  src={url}
                  alt=""
                  className="max-w-60 max-h-45 rounded-[6px] block"
                  onError={again}
                />
              </button>
            ) : (
              <>
                <span
                  className="inline-flex justify-center w-6 text-muted-foreground"
                  aria-hidden="true"
                >
                  <FileText size={16} />
                </span>
                <span className="flex flex-col min-w-0">
                  {url ? (
                    <a
                      className="text-[12.5px] overflow-hidden text-ellipsis whitespace-nowrap"
                      href={url}
                      download={a.name}
                    >
                      {a.name}
                    </a>
                  ) : (
                    <span className="text-[12.5px] overflow-hidden text-ellipsis whitespace-nowrap">
                      {a.name}
                    </span>
                  )}
                  <span className="text-[12px] text-muted-foreground">{formatBytes(a.size)}</span>
                </span>
              </>
            )}
          </li>
        );
      })}
      {shown && (
        <ImageViewer
          src={urls[shown.id as AttachmentId]}
          name={shown.name}
          onClose={() => setShownId(null)}
          onError={again}
          among={{
            keys: props.attachments.filter((a) => a.kind === "image").map((a) => a.id as string),
            at: shown.id,
            show: setShownId,
          }}
        />
      )}
    </ul>
  );
}
