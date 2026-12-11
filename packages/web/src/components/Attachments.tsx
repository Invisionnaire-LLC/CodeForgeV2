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

/**
 * The composer's attachments (S18): limits checked before upload, previews, remove buttons, and
 * an upload per file to the data directory as soon as it is added.
 */
export function useAttachmentDraft(accepts: { images: boolean; files: boolean }) {
  const [items, setItems] = useState<DraftAttachment[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Previews are object URLs: release them when they leave.
  useEffect(
    () => () => {
      for (const item of itemsRef.current) if (item.preview) URL.revokeObjectURL(item.preview);
    },
    [],
  );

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
        if (result.ok) patch(key, { status: "ready", ref: result.ref });
        else patch(key, { status: "error", error: errorText(result.code) });
      }
    },
    [accepts.files, accepts.images, patch],
  );

  const remove = (key: string) =>
    setItems((list) => {
      const gone = list.find((i) => i.key === key);
      if (gone?.preview) URL.revokeObjectURL(gone.preview);
      return list.filter((i) => i.key !== key);
    });

  const clear = () => {
    for (const item of itemsRef.current) if (item.preview) URL.revokeObjectURL(item.preview);
    setItems([]);
  };

  return {
    items,
    add,
    remove,
    clear,
    uploading: items.some((i) => i.status === "uploading"),
    readyIds: items.flatMap((i) => (i.status === "ready" && i.ref ? [i.ref.id] : [])),
  };
}

export function AttachmentChips(props: {
  items: readonly DraftAttachment[];
  onRemove(key: string): void;
  className?: string;
}) {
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
            <img src={item.preview} alt="" className="w-9 h-9 [object-fit:cover] rounded-[4px]" />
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
    </ul>
  );
}

/** A sent message's attachments: images through short-lived signed URLs, files as chips. */
export function MessageAttachments(props: { attachments: readonly AttachmentRef[] }) {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const ids = props.attachments.map((a) => a.id).join(",");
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
  }, [client, ids, live]);
  if (props.attachments.length === 0) return null;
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
              <a href={url} target="_blank" rel="noopener noreferrer">
                <img src={url} alt={a.name} className="max-w-60 max-h-45 rounded-[6px] block" />
              </a>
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
    </ul>
  );
}
