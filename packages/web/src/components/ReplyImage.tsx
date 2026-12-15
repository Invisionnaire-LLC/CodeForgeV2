import { createContext, useContext, useEffect, useState } from "react";
import { t } from "../i18n/t.ts";
import { ImageViewer } from "./ImageViewer.tsx";
import { imageSource } from "./imageSource.ts";

/**
 * Asks the server for an address to show a local image from. The thread page provides it;
 * markdown drawn anywhere else shows an image's description only.
 */
export const ImageLinks = createContext<((path: string) => Promise<string>) | null>(null);

/** Whether the image is a link's own content: a click then follows the link. */
export const InLink = createContext(false);

function LocalImage(props: { path: string; alt: string }) {
  const link = useContext(ImageLinks);
  const linked = useContext(InLink);
  const [url, setUrl] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    setUrl(null);
    if (!link) return;
    let current = true;
    link(props.path).then(
      (found) => {
        if (current) setUrl(found);
      },
      // Not an image, outside the project, or gone: the description stays.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [link, props.path]);
  if (url === null)
    return <span className="text-muted-foreground italic">{props.alt || props.path}</span>;
  const image = (
    <img
      className="block max-w-full max-h-120 border border-border rounded-sm"
      src={url}
      alt={props.alt}
      loading="lazy"
      onError={() => setUrl(null)}
    />
  );
  if (linked) return image;
  const name = props.alt || props.path;
  return (
    <>
      <button
        type="button"
        className="block max-w-full cursor-zoom-in border-0 bg-transparent p-0"
        aria-label={t("item.imageOpen", { name })}
        onClick={() => setShown(true)}
      >
        {image}
      </button>
      {shown && <ImageViewer src={url} name={name} onClose={() => setShown(false)} />}
    </>
  );
}

/** An image in a reply: a local file shown through the server, a remote one as a link. */
export function ReplyImage(props: { src: string; alt: string }) {
  const source = imageSource(props.src);
  if (source.kind === "local") return <LocalImage path={source.path} alt={props.alt} />;
  if (source.kind === "remote") {
    return (
      <a href={source.url} target="_blank" rel="noopener noreferrer">
        {props.alt || source.url}
      </a>
    );
  }
  return <span className="text-muted-foreground italic">{props.alt}</span>;
}
