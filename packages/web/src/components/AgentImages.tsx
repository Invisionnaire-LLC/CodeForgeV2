import type { ImageUrls, KeptImage } from "@codeforge/contracts";
import { useEffect, useState } from "react";
import { Dialog, DialogTitle } from "~/components/ui/dialog.tsx";
import { cn } from "~/lib/utils.ts";
import { useClient, useConnection } from "../client.tsx";
import { t } from "../i18n/t.ts";

/** How often a strip asks for new addresses when its images do not load. */
const MOST_TRIES = 3;

/**
 * Images the agent looked at, made or got from a tool, as thumbnails in the thread; a click
 * shows one larger, over the page (decision 329). A generated image is the answer itself, so it
 * is drawn `large`.
 */
export function AgentImages(props: { images: readonly KeptImage[]; large?: boolean }) {
  const client = useClient();
  const live = useConnection((s) => s.status === "live");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [tries, setTries] = useState(0);
  const [shown, setShown] = useState<KeptImage | null>(null);
  const names = [...new Set(props.images.map((i) => i.image))].join(",");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another try asks again.
  useEffect(() => {
    if (!live || names === "") return;
    let current = true;
    client.call("image.urls", { images: names.split(",").slice(0, 100) }).then(
      (r) => {
        if (current) setUrls((r as ImageUrls).urls);
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, names, live, tries]);
  if (props.images.length === 0) return null;
  // An address lasts ten minutes, and an image far down the thread may be fetched later.
  const again = () => setTries((n) => Math.min(n + 1, MOST_TRIES));
  const nameOf = (image: KeptImage) => image.path?.split(/[\\/]/).pop() || t("item.image");
  return (
    <div className="mt-1 mb-2 flex flex-wrap gap-1.5">
      {props.images.map((image, n) => (
        <button
          // biome-ignore lint/suspicious/noArrayIndexKey: one image may be looked at twice.
          key={`${n}-${image.image}`}
          type="button"
          className={cn(
            "max-w-full cursor-pointer overflow-hidden rounded-[8px] border border-border bg-card p-0",
            props.large ? "min-h-12" : "h-24 min-w-24",
          )}
          title={image.path}
          aria-label={t("item.imageOpen", { name: nameOf(image) })}
          onClick={() => setShown(image)}
        >
          {urls[image.image] && (
            <img
              src={urls[image.image]}
              alt=""
              loading="lazy"
              className={cn(
                "block",
                props.large ? "max-h-80 max-w-full" : "h-full max-w-48 [object-fit:cover]",
              )}
              onError={again}
            />
          )}
        </button>
      ))}
      {shown && (
        <Dialog onClose={() => setShown(null)} className="w-[fit-content] p-1.5">
          <DialogTitle className="sr-only">{nameOf(shown)}</DialogTitle>
          <button
            type="button"
            className="block cursor-pointer border-0 bg-transparent p-0"
            aria-label={t("item.imageClose")}
            onClick={() => setShown(null)}
          >
            <img
              src={urls[shown.image]}
              alt={nameOf(shown)}
              className="block max-w-full rounded-sm"
              style={{ maxHeight: "80vh" }}
              onError={again}
            />
          </button>
        </Dialog>
      )}
    </div>
  );
}
